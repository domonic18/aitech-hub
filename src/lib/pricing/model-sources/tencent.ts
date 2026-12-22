/**
 * 腾讯云混元(Hunyuan)按量模型牌价(M74 批B;2026-12-22 TokenHub 改版适配):
 * 静态取数 + DOM 解析。原混元刊例价文档(1729/97731)已改为 TokenHub 计费方式
 * 说明,真实价格迁到 TokenHub 模型价格页(1823/130055,静态 fetch 即可,不需
 * headless)。该页按地区 tab(广州 is-active / 新加坡未选中)与板块分区:
 * - 取 h2「在线推理场景」下 h3「语言模型」「多模态理解模型」的表:
 *   模型名称 | model(调用参数) | 条件(token) | 峰谷计费 | 推理输入(元/百万 tokens)
 *   | 推理输出(元/百万 tokens) | 缓存命中(元/百万 tokens) | …
 * - 只收混元家族(显示名或调用参数以 Hy/Hunyuan 开头;TokenHub 上转售的第三方
 *   模型不属于本源口径,不收);模型键取调用参数首个 id(多模态表无调用参数列,
 *   用显示名);峰谷/条件列非「-」的行价形不唯一,跳过不猜
 * - 视觉/语音/3D/宠物工具/批量推理/联网搜索/多媒体工具等板块不是在线推理
 *   token 刊例价,不收
 *
 * 上下文出处(伴生页):TokenHub 模型列表(1823/130051)语言模型/多模态理解模型
 * 表的「上下文窗口（Token）」列,按显示名与调用参数全部别名建索引。
 */
import * as cheerio from "cheerio";

import type { SnapshotSink } from "../../collect/snapshot-capture";
import { logInfo } from "../../logger";
import { formatContextTokens, normalizeModelKey, parseContextTokens } from "../context";
import type { ModelPrefillRow } from "../crawlers";

/** TokenHub 模型价格(种子初始值;运行期 URL 归 crawl_source 后台可调) */
export const TENCENT_HUNYUAN_URL = "https://cloud.tencent.com/document/product/1823/130055";

/** TokenHub 模型列表(伴生页·上下文出处:上下文窗口（Token）列) */
export const TENCENT_HUNYUAN_MODELS_URL = "https://cloud.tencent.com/document/product/1823/130051";

/** cheerio 元素类型(从 find 返回类型反推,免直依赖 domhandler) */
type CheerioEl =
  ReturnType<ReturnType<cheerio.CheerioAPI["root"]>["find"]> extends cheerio.Cheerio<infer T>
    ? T
    : never;

/** 混元家族判定(显示名或调用参数以 Hy4 / Hy- / Hunyuan 开头) */
const HUNYUAN_KEY_RE = /^(?:hy\d|hy-|hunyuan)/i;

function isHunyuan(displayName: string, apiTokens: string[]): boolean {
  return HUNYUAN_KEY_RE.test(displayName.trim()) || apiTokens.some((t) => HUNYUAN_KEY_RE.test(t));
}

/**
 * 表格单元格 → 文本项。文档站是 slate 渲染,一格可含多个 div(如调用参数列
 * 的两个别名),按格内 div 逐个取文本;无 div 则按纯文本切分。
 */
function cellTokens($: cheerio.CheerioAPI, el: CheerioEl): string[] {
  const cell = $(el);
  const divs = cell.children("div");
  const items =
    divs.length > 0
      ? divs.map((_, d) => $(d).text().replace(/\s+/g, " ").trim()).get()
      : cell.text().replace(/\s+/g, " ").trim().split(/\s+/);
  return items.filter((t) => t !== "" && t !== "-");
}

/** 价格格数值(「0.5」→ 0.5;「-」/空/非数 → null) */
function numericCell(text: string): number | null {
  const t = text.replace(/\s+/g, "").trim();
  return /^\d+(?:\.\d+)?$/.test(t) ? Number(t) : null;
}

/** 显示名去括号附注(「Hy4 preview（2026-12-07下线）」→「Hy4 preview」) */
function cleanDisplayName(text: string): string {
  return text
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 伴生页(TokenHub 模型列表)取数+解析(失败返回空表并记日志,不连坐主源):
 * 牌价表不带上下文档位,上下文只在这一页;它挂了不该让价一起丢。
 */
export async function fetchTencentContextMap(sink?: SnapshotSink): Promise<Map<string, string>> {
  try {
    const res = await fetch(TENCENT_HUNYUAN_MODELS_URL, { cache: "no-store" });
    const html = await res.text();
    await sink?.({ tab: "models", html, httpStatus: res.status });
    if (!res.ok) throw new Error(`http ${res.status}`);
    return parseTencentModelContexts(html);
  } catch (e) {
    logInfo("pricing.source.context_fetch_failed", {
      source: "tencent-hunyuan",
      error: e instanceof Error ? e.message : String(e),
    });
    return new Map();
  }
}

/**
 * TokenHub 模型列表 → 归一模型名 → 上下文窗口(如「1M」「256k」)。
 * 只认带「模型名称」「上下文窗口（Token）」列的表(语言/多模态理解等);
 * 显示名(去下线附注)与调用参数全部别名都入索引,牌价行按键任一形态可命中。
 */
export function parseTencentModelContexts(html: string): Map<string, string> {
  const $ = cheerio.load(html);
  const map = new Map<string, string>();
  $("table").each((_, table) => {
    const trs = $(table).find("tr");
    const headers = trs
      .first()
      .children("td,th")
      .map((_, c) => $(c).text().replace(/\s+/g, " ").trim())
      .get();
    const nameCol = headers.findIndex((h) => h === "模型名称");
    const apiCol = headers.findIndex((h) => h.includes("调用参数"));
    const ctxCol = headers.findIndex((h) => h.includes("上下文窗口"));
    if (nameCol === -1 || ctxCol === -1) return;
    trs.slice(1).each((_, tr) => {
      const cells = $(tr).children("td,th");
      if (cells.length <= Math.max(nameCol, ctxCol)) return;
      const displayName = cleanDisplayName(
        $(cells[nameCol as number])
          .text()
          .replace(/\s+/g, " "),
      );
      const context = $(cells[ctxCol as number])
        .text()
        .replace(/\s+/g, " ")
        .trim();
      if (displayName === "" || !/^[\d.]+\s*[kKmM]$/.test(context)) return;
      const keys = new Set<string>();
      const displayKey = normalizeModelKey(displayName);
      if (displayKey !== "") keys.add(displayKey);
      const apiEl = apiCol !== -1 ? cells[apiCol] : undefined;
      if (apiEl !== undefined) {
        for (const t of cellTokens($, apiEl)) {
          const key = normalizeModelKey(t);
          if (key !== "") keys.add(key);
        }
      }
      for (const key of keys) map.set(key, context);
    });
  });
  return map;
}

/**
 * 牌价行模型名 → 上下文。行名与文档名形态不一(「Hy4 flash」vs「hy4-flash」,
 * 「HY-Vision-1.5-Thinking」vs「hunyuan-t1-vision-20250916」),归一后精确匹配;
 * 匹配不上再按「文档名以行名开头」前缀兜底。
 */
export function matchTencentContext(modelKey: string, map: Map<string, string>): string | null {
  const key = normalizeModelKey(modelKey);
  if (key === "") return null;
  const exact = map.get(key);
  if (exact !== undefined) return exact;
  for (const [docKey, context] of map) {
    if (docKey.startsWith(`${key}-`)) return context;
  }
  return null;
}

/** 给牌价行补上下文窗口(混元是 token 计价模型,全表都补) */
export function applyTencentContexts(
  rows: ModelPrefillRow[],
  map: Map<string, string>,
): ModelPrefillRow[] {
  return rows.map((r) => {
    const context = matchTencentContext(r.modelKey, map);
    if (context === null) return r;
    const tokens = parseContextTokens(context);
    if (tokens === null) return r;
    return { ...r, contextWindow: formatContextTokens(tokens) };
  });
}

/** 腾讯云 TokenHub 混元价格页解析(纯函数,fixture 单测锚) */
export function parseTencentHunyuan(html: string, sourceUrl: string, now: Date): ModelPrefillRow[] {
  const $ = cheerio.load(html);
  const out: ModelPrefillRow[] = [];
  let h2 = "";
  let h3 = "";
  $("h2,h3,table").each((_, el) => {
    const node = $(el);
    if (node.is("h2")) {
      h2 = node.text().replace(/\s+/g, " ").trim();
      h3 = "";
      return;
    }
    if (node.is("h3")) {
      h3 = node.text().replace(/\s+/g, " ").trim();
      return;
    }
    if (!h2.includes("在线推理")) return;
    if (!h3.includes("语言模型") && !h3.includes("多模态理解模型")) return;
    // 地区 tab:只取选中的(广州);未选中的 tab(新加坡)同表不同区,不收
    const tab = node.closest(".tse-tabs__cont");
    if (tab.length > 0 && !tab.hasClass("is-active")) return;
    const trs = node.find("tr");
    const headers = trs
      .first()
      .children("td,th")
      .map((_, c) => $(c).text().replace(/\s+/g, " ").trim())
      .get();
    const nameCol = headers.findIndex((h) => h === "模型名称");
    const apiCol = headers.findIndex((h) => h.includes("调用参数"));
    const condCol = headers.findIndex((h) => h.includes("条件"));
    const peakCol = headers.findIndex((h) => h.includes("峰谷"));
    const inputCol = headers.findIndex((h) => h.includes("推理输入"));
    const outputCol = headers.findIndex((h) => h.includes("推理输出"));
    const cacheCol = headers.findIndex((h) => h.includes("缓存命中"));
    if (nameCol === -1 || inputCol === -1 || outputCol === -1) return;
    if (!headers[inputCol]!.includes("百万 tokens")) return;
    trs.slice(1).each((_, tr) => {
      const cells = $(tr).children("td,th");
      if (cells.length <= Math.max(nameCol, inputCol, outputCol)) return;
      const displayName = cleanDisplayName($(cells[nameCol]).text().replace(/\s+/g, " "));
      if (displayName === "") return;
      const condText = condCol === -1 ? "-" : $(cells[condCol]).text().replace(/\s+/g, " ").trim();
      if (condText !== "-" && condText !== "") return; // 条件价不混入基准
      const peakText = peakCol === -1 ? "-" : $(cells[peakCol]).text().replace(/\s+/g, " ").trim();
      if (peakText !== "-" && peakText !== "") return; // 峰谷价不混入基准
      const apiTokens = apiCol !== -1 && apiCol < cells.length ? cellTokens($, cells[apiCol]!) : [];
      if (!isHunyuan(displayName, apiTokens)) return;
      const inputPrice = numericCell($(cells[inputCol]).text());
      const outputPrice = numericCell($(cells[outputCol]).text());
      if (inputPrice === null && outputPrice === null) return; // 无价不臆测
      const cachePrice =
        cacheCol !== -1 && cacheCol < cells.length ? numericCell($(cells[cacheCol]).text()) : null;
      const modelKey = apiTokens[0] ?? displayName;
      const aliases = apiTokens.length > 1 ? `;含别名 ${apiTokens.slice(1).join("/")}` : "";
      out.push({
        vendor: "腾讯云",
        modelKey,
        currency: "CNY",
        inputPrice,
        outputPrice,
        contextWindow: null,
        note: `[官方页爬虫 ${now.toISOString().slice(0, 10)}] TokenHub 混元在线推理价(每百万 tokens)${aliases}`,
        dataAsOf: now,
        sourceUrl,
        region: "cn",
        providerKey: "tencent-cloud",
        freeTier: null,
        tiers: [
          {
            tierLabel: "默认",
            inputPrice,
            outputPrice,
            cachePrice,
            minTokens: null,
            maxTokens: null,
            unit: "per_1m_tokens",
          },
        ],
      });
    });
  });
  if (out.length === 0) throw new Error("tencent 混元价格表未匹配(页面可能改版)");
  return out;
}
