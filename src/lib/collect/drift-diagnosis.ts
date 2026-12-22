/**
 * 漂移自动诊断(2026-12-22 采集层鲁棒性 L4):解析失败(parse-drift)时取同源上一份
 * 成功快照,对比新旧原文的**链接模式 / 表头 / 体积**,把「变了什么」写进错误原文
 * 与事件——搜索引擎「历史副本 + 变化检测 + wrapper repair」口径。此前这步靠巡检
 * agent 手工拉两份快照做 diff(#359 的 issue 正文就是这么来的),现在机器先做。
 *
 * 纯函数段零 IO(diffHtml 链路单测锚);loadLastSuccessHtml 读库+桶;诊断本身任何
 * 失败只留痕返回 null——诊断是可观测增强,不许拖垮采集主流程。
 */
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

import { prisma } from "@/lib/db";
import { logWarn } from "@/lib/logger";

import { SNAPSHOT_PARSE_SUCCESS } from "./constants";
import { snapshotStore, type SnapshotStore } from "./snapshot-store";

const gunzipAsync = promisify(gunzip);

/** 路径 → 模式:含连字符/数字或长度 >12 的段视为 slug 折成 *,其余视为结构词保留
 * (/en/blog/kimi-k3 → /en/blog/*;/providers/123 → /providers/*;/blog/page/2 → /blog/page/*;
 * 结构词也可能长(providers/announcements),故纯字母段不按长度折) */
export function pathPattern(pathname: string): string {
  const segments = pathname
    .replace(/\/$/, "")
    .split("/")
    .filter((s) => s !== "")
    .map((s) => (/-|\d/.test(s) || s.length > 12 ? "*" : s));
  return `/${segments.join("/")}`;
}

/** 原文里所有可解析链接的模式计数(站外/非 http 协议/页内锚点不收) */
export function linkPatterns(html: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of html.matchAll(/\shref="([^"]+)"/g)) {
    const href = m[1];
    // 页内锚点与非 http(s) 协议(mailto:/javascript:)不计;相对路径与站外 http 都按 pathname 归模式
    if (href.startsWith("#") || (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^https?:/i.test(href))) {
      continue;
    }
    try {
      const key = pathPattern(new URL(href, "http://relative.invalid").pathname);
      out.set(key, (out.get(key) ?? 0) + 1);
    } catch {
      // 非法 URL 不计
    }
  }
  return out;
}

/** 表头文字集合(<th> 去 tag);牌价页改版最先变的就是表头 */
export function tableHeaders(html: string): Set<string> {
  const out = new Set<string>();
  for (const m of html.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)) {
    const text = m[1]
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (text !== "") out.add(text);
  }
  return out;
}

function topChanged(prev: Map<string, number>, cur: Map<string, number>): [string[], string[]] {
  const added = [...cur]
    .filter(([k]) => !prev.has(k))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, n]) => `+${k}(${n})`);
  const removed = [...prev]
    .filter(([k]) => !cur.has(k))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, n]) => `−${k}(${n})`);
  return [added, removed];
}

const kb = (n: number): string => `${Math.round(n / 1024)}KB`;

/** 新旧原文对比 → 一句话诊断(进错误原文/事件;≤ ~300 字符) */
export function diffHtml(prevHtml: string, curHtml: string, prevAt: Date | null): string {
  const parts: string[] = [];
  const [linksAdded, linksRemoved] = topChanged(linkPatterns(prevHtml), linkPatterns(curHtml));
  if (linksAdded.length > 0 || linksRemoved.length > 0) {
    parts.push(`链接模式 ${[...linksAdded, ...linksRemoved].join(" ")}`);
  } else {
    parts.push("链接模式无变化");
  }
  const prevHeads = tableHeaders(prevHtml);
  const curHeads = tableHeaders(curHtml);
  const headsAdded = [...curHeads].filter((h) => !prevHeads.has(h)).slice(0, 3);
  const headsRemoved = [...prevHeads].filter((h) => !curHeads.has(h)).slice(0, 3);
  if (headsAdded.length > 0 || headsRemoved.length > 0) {
    parts.push(
      `表头 ${[...headsRemoved.map((h) => `−「${h}」`), ...headsAdded.map((h) => `+「${h}」`)].join(" ")}`,
    );
  }
  parts.push(`体积 ${kb(prevHtml.length)}→${kb(curHtml.length)}`);
  const when =
    prevAt === null ? "" : `对比 ${prevAt.toISOString().slice(0, 16).replace("T", " ")}Z 成功快照:`;
  return `${when}${parts.join(";")}`;
}

/** 同源同 tab 上一份成功快照原文(当前轮的行还是 pending,天然排除);没有 → null */
export async function loadLastSuccessHtml(
  sourceId: number,
  tab: string,
  store: SnapshotStore = snapshotStore,
): Promise<{ html: string; capturedAt: Date } | null> {
  const row = await prisma.crawlSnapshot.findFirst({
    where: { sourceId, tab, parseStatus: SNAPSHOT_PARSE_SUCCESS },
    orderBy: { capturedAt: "desc" },
    select: { storageKey: true, capturedAt: true },
  });
  if (row === null) return null;
  const buf = await store.get(row.storageKey);
  if (buf === null) return null;
  return { html: (await gunzipAsync(buf)).toString("utf8"), capturedAt: row.capturedAt };
}

/** 诊断入口:取上次成功快照 → diff;任何失败只留痕返回 null(不拖垮采集) */
export async function diagnoseDrift(
  sourceId: number,
  tab: string,
  currentHtml: string,
  store: SnapshotStore = snapshotStore,
): Promise<string | null> {
  try {
    const prev = await loadLastSuccessHtml(sourceId, tab, store);
    if (prev === null) return null;
    return diffHtml(prev.html, currentHtml, prev.capturedAt);
  } catch (e) {
    logWarn("crawl.drift_diagnosis_failed", { sourceId, tab, error: e });
    return null;
  }
}
