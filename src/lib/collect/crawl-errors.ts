/**
 * 采集失败分类学(2026-12-22 采集层鲁棒性 L0):错误 → 五类,驱动重试策略与
 * 健康度记法。搜索引擎口径——**瞬态(网络抖动)与真故障(改版/站点拒绝)分开
 * 对待**:只有瞬态才值得轮内重试,解析类失败重试无意义(deepseek #346 教训:
 * 页面形态变了,重试一百次还是 0 条)。
 *
 * 分两步判:先沿 cause 链找带类型的错误(CrawlHttpError / ParseDriftError /
 * RateLimitedError / undici 错误码 / 超时名),找不到再按人话消息兜底——
 * 存量解析器抛的是裸 Error("…未匹配(页面可能改版)"),逐处改造不值当。
 * 人话翻译(describeCrawlError)仍在 telegram/crawl-error,本模块只管分类。
 */
import { RateLimitedError } from "@/lib/telegram/adapters/rss";

export type CrawlErrorClass =
  /** 连接超时/重置/DNS 抖动/5xx/渲染调用超时——重试一次通常就好 */
  | "transient-network"
  /** 429/并发满员——顺延不记失败(既有 RateLimitedError 语义) */
  | "rate-limited"
  /** 目标站明确拒绝(403/404/410)或 TLS 证书问题——重试无意义 */
  | "http-permanent"
  /** 解析 0 条/结构未匹配(页面可能改版)——永不重试,走兜底与漂移诊断 */
  | "parse-drift"
  /** 其余:代码缺陷/配置缺失 */
  | "internal";

export const CRAWL_ERROR_CLASS_LABEL: Record<CrawlErrorClass, string> = {
  "transient-network": "网络瞬态",
  "rate-limited": "限频",
  "http-permanent": "站点拒绝",
  "parse-drift": "疑似改版",
  internal: "内部错误",
};

/** 取到非 2xx 的目标站答复(状态码随错误走,分类/重试按码判) */
export class CrawlHttpError extends Error {
  constructor(
    readonly status: number,
    message = `http ${status}`,
  ) {
    super(message);
    this.name = "CrawlHttpError";
  }
}

/** 页面取到了但认不出(解析 0 条/结构未匹配)——重试无意义,要的是漂移诊断 */
export class ParseDriftError extends Error {
  constructor(message: string, opts?: { cause?: unknown }) {
    super(message, opts);
    this.name = "ParseDriftError";
  }
}

/** undici/Node 网络层瞬态错误码(重试一次的收益高、代价低) */
const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "ECONNREFUSED",
  "EAI_AGAIN",
  "ENOTFOUND",
  "EPIPE",
  "ECONNABORTED",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);

/** 重试也过不去的连接层错误(TLS/证书——等对方修) */
const PERMANENT_CODES = new Set([
  "EPROTO",
  "CERT_HAS_EXPIRED",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
]);

/** 存量裸 Error 的改版类人话(各解析器 throw 文案的公共子串) */
const DRIFT_MESSAGE_RE =
  /\(页面可能改版\)|疑似页面改版|列表解析 0 条|枚举为空|全量解析失败|结构未匹配|行结构未匹配/;

/** 人话里的 HTTP 状态(vendor feed HTTP 503 / http 404 / snapshot http 502) */
const HTTP_MESSAGE_RE = /(?:HTTP|http)\s+(\d{3})/;

/** 标签回判:labelCrawlError 的前缀在只传字符串的边界(crawlModelSource.error、
 * 健康快照 lastError)流转后,分类仍可从文案还原——标签即契约 */
const LABEL_PREFIX_RE = /^\[(网络瞬态|限频|站点拒绝|疑似改版|内部错误)\] /;
const CLASS_OF_LABEL = new Map(
  Object.entries(CRAWL_ERROR_CLASS_LABEL).map(([cls, label]) => [label, cls as CrawlErrorClass]),
);

function classOfStatus(status: number): CrawlErrorClass {
  if (status === 429) return "rate-limited";
  if (status >= 500) return "transient-network";
  return "http-permanent";
}

function classOfNode(err: Error): CrawlErrorClass | null {
  if (err instanceof RateLimitedError) return "rate-limited";
  if (err instanceof CrawlHttpError) return classOfStatus(err.status);
  if (err instanceof ParseDriftError) return "parse-drift";
  // AbortSignal.timeout 触发的 DOMException:TimeoutError(超时)/AbortError(中止)
  if (err.name === "TimeoutError" || err.name === "AbortError") return "transient-network";
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string") {
    if (TRANSIENT_CODES.has(code)) return "transient-network";
    if (PERMANENT_CODES.has(code)) return "http-permanent";
  }
  return null;
}

/** 沿 cause 链(≤5 层)找类型化结论;全链无果再按最内层消息兜底 */
export function classifyCrawlError(err: unknown): CrawlErrorClass {
  let cur: unknown = err;
  let depth = 0;
  let innermostMessage = "";
  while (cur !== undefined && cur !== null && depth < 5) {
    if (!(cur instanceof Error)) break;
    const typed = classOfNode(cur);
    if (typed !== null) return typed;
    innermostMessage = cur.message;
    cur = (cur as { cause?: unknown }).cause;
    depth += 1;
  }
  if (innermostMessage !== "") {
    const labeled = CLASS_OF_LABEL.get(LABEL_PREFIX_RE.exec(innermostMessage)?.[1] ?? "");
    if (labeled !== undefined) return labeled;
    const status = HTTP_MESSAGE_RE.exec(innermostMessage);
    if (status !== null) return classOfStatus(Number(status[1]));
    if (DRIFT_MESSAGE_RE.test(innermostMessage)) return "parse-drift";
    if (/超时/.test(innermostMessage)) return "transient-network";
  }
  return "internal";
}

/** 轮内重试的唯一判据:只有网络瞬态值得再来一次 */
export function isTransientCrawlError(err: unknown): boolean {
  return classifyCrawlError(err) === "transient-network";
}

/** 失败根因人话加分类前缀:健康快照 lastError / BullMQ failedReason 一眼可判
 * 「网络抖动等自愈」还是「改版要人修」,巡检建单不再靠猜;已有前缀不加第二层 */
export function labelCrawlError(err: unknown, reason: string): string {
  if (LABEL_PREFIX_RE.test(reason)) return reason;
  return `[${CRAWL_ERROR_CLASS_LABEL[classifyCrawlError(err)]}] ${reason}`;
}

/** 批量页全灭时的失败汇总(#360 词元所):逐页错误按类计数写进文案,一眼分清
 * 「全批被挡/超时」与「全批页面认不出」;单类保留其类(cause 链直达原错),
 * 混合类判疑似改版交人工。total 含未抛错但解析 0 条的页(silent)。 */
export function summarizePageFailures(scope: string, total: number, failures: unknown[]): Error {
  if (failures.length === 0) {
    return new ParseDriftError(`${scope}全部解析 0 条(${total} 页,疑似改版)`);
  }
  const tally = new Map<CrawlErrorClass, number>();
  for (const e of failures) {
    const cls = classifyCrawlError(e);
    tally.set(cls, (tally.get(cls) ?? 0) + 1);
  }
  const parts = [...tally].map(([cls, n]) => `${CRAWL_ERROR_CLASS_LABEL[cls]}×${n}`);
  const silent = total - failures.length;
  if (silent > 0) parts.push(`解析 0 条×${silent}`);
  const msg = `${scope}全部失败(${total} 页:${parts.join("、")})`;
  const last = failures.at(-1);
  const single = tally.size === 1 && silent === 0 ? [...tally.keys()][0] : undefined;
  if (single !== undefined && single !== "parse-drift" && last instanceof Error) {
    return new Error(`${msg}:${last.message}`, { cause: last });
  }
  return new ParseDriftError(msg, last === undefined ? undefined : { cause: last });
}
