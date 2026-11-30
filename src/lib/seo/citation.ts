/**
 * GEO 引用回链标记(2026-11-29 批):citation 串里的 URL 带 ?c=ai,AI 抄走后
 * 用户点进来即带该标记 →「被 AI 引用后回访」可直接归因,不靠时序推断。
 *
 * 参数名取短名是刻意的:URL 越长,被 AI 截断/改写的概率越高(改写后标记即失效)。
 * 归因口径:引用回链单列 sourceName=ai_cite,区别于 chatgpt/perplexity 等
 * referrer 归类(后者是「从 AI 界面点进来」,前者是「AI 答案里引了我们的链接」)。
 */
export const CITE_PARAM = "c";
export const CITE_VALUE_AI = "ai";
/** 引用回链的归因名(与 StatsReferrerDaily.source_name 同口径) */
export const CITE_SOURCE_NAME = "ai_cite";

/** 给站内路径加引用回链标记(绝对化由调用方决定,此处只拼路径) */
export function withCiteParam(path: string): string {
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}${CITE_PARAM}=${CITE_VALUE_AI}`;
}

/**
 * 解析请求里的引用标记;非 ai 标记(乱填或未来扩展)一律 null(不归因)。
 */
export function parseCiteParam(value: string | null | undefined): string | null {
  return value === CITE_VALUE_AI ? CITE_VALUE_AI : null;
}
