/**
 * 机器面 Markdown 形态识别(GEO 2026-11-29 批):
 *
 * canonical 文章路径带尾斜杠(/post/<id>-<slug>/),而 agent 照 llms.txt 指引
 * 「URL 后加 .md」会拼出 /post/<id>-<slug>/.md —— 原 rewrite 只认无尾斜杠形态,
 * 带斜杠形态 404(线上实测),agent 抓不到就是白扔流量。
 *
 * 三种形态统一映射到内部目标 /md/post/<seg>:
 *   ① /post/<seg>.md     原 rewrite 形态(保留)
 *   ② /post/<seg>/.md   canonical + .md(agent 最常见拼法)
 *   ③ /post/<seg>/      canonical + Accept: text/markdown 协商
 *
 * 边缘环境安全:零 IO 纯函数(同 stats/bots.ts 纪律,勿引 node:crypto 系模块)。
 */
import { parsePostSegment } from "@/lib/content/post-path";

/** 内部 Markdown 路由前缀(与 src/app/md/[...slug] 路由同口径) */
export const MD_ROUTE_PREFIX = "/md/post";

/**
 * Accept 协商:要 text/markdown 且不含 text/html。
 * 浏览器与常规抓取器都带 text/html,两者同现时以 HTML 为准(不给页面换内容形态)。
 */
export function wantsMarkdown(accept: string | null | undefined): boolean {
  if (!accept) return false;
  const a = accept.toLowerCase();
  if (!a.includes("text/markdown")) return false;
  return !a.includes("text/html");
}

/** 路径(+Accept) → 内部 Markdown 目标;不命中返回 null(照常走页面路由) */
export function markdownVariantTarget(pathname: string, accept?: string | null): string | null {
  const explicit = /^\/post\/([^/]+)(?:\/)?\.md$/.exec(pathname);
  if (explicit) return mdTarget(explicit[1]);
  if (wantsMarkdown(accept)) {
    const canonical = /^\/post\/([^/]+)\/$/.exec(pathname);
    if (canonical) return mdTarget(canonical[1]);
  }
  return null;
}

/** 非 id 锚定形态不服务(与路由侧 404 口径一致:解析失败即不命中) */
function mdTarget(seg: string): string | null {
  if (parsePostSegment(seg) === null) return null;
  return `${MD_ROUTE_PREFIX}/${seg}`;
}
