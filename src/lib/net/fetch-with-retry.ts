/**
 * 轮内短退避重试(2026-12-22 采集层鲁棒性 L1,#357):多个日更渠道因
 * UND_ERR_CONNECT_TIMEOUT / ECONNRESET 这类网络层抖动「一轮双败 → degraded →
 * 次日自愈」,告警信噪比低。搜索引擎口径:瞬态错误退避重试、**不计站点故障**;
 * 解析类错误(页面改版)重试无意义,不在此处处理。
 *
 * 只对 transient-network 类重试(分类单一出处在 collect/crawl-errors);
 * 重试成功即本轮成功,连败不增;重试亦失败照常上抛,真故障的升级路径不变。
 * 日志不含 URL(token 鉴权 feed 的凭证在 query),只记 host。
 */
import { logger } from "@/lib/logger";

import { CrawlHttpError, isTransientCrawlError } from "../collect/crawl-errors";
import { describeCrawlError } from "../telegram/crawl-error";

export interface RetryOptions {
  /** 额外尝试次数(默认 1:短退避后再来一次) */
  retries?: number;
  /** 重试前退避(默认 5s;单测置 0) */
  backoffMs?: number;
  /** 失败是否值得再来一次(默认:网络瞬态) */
  shouldRetry?: (err: unknown) => boolean;
}

const DEFAULT_BACKOFF_MS = 5_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 通用重试壳:attempt 从 1 起,调用方据此每次新建超时 signal(复用已中止的 signal 重试必秒败) */
export async function withRetry<T>(
  run: (attempt: number) => Promise<T>,
  opts: RetryOptions = {},
  logHost = "",
): Promise<T> {
  const retries = opts.retries ?? 1;
  const backoffMs = opts.backoffMs ?? DEFAULT_BACKOFF_MS;
  const shouldRetry = opts.shouldRetry ?? isTransientCrawlError;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run(attempt);
    } catch (e) {
      if (attempt > retries || !shouldRetry(e)) throw e;
      logger.warn({
        event: "net.fetch_retry",
        host: logHost,
        attempt: attempt + 1,
        reason: describeCrawlError(e).slice(0, 200),
      });
      if (backoffMs > 0) await sleep(backoffMs);
    }
  }
}

export interface FetchRetryOptions extends RetryOptions {
  /** 单次尝试超时(每次尝试新建 AbortSignal.timeout;给了则不透传 init.signal) */
  timeoutMs?: number;
  /** 响应状态触发重试(默认 ≥500:目标站 5xx 是瞬态);不命中原样返回 Response 交调用方判 */
  retryOnStatus?: (status: number) => boolean;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/** fetch + 瞬态重试:网络层异常与 5xx 各至多重试 opts.retries 次 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  opts: FetchRetryOptions = {},
): Promise<Response> {
  const retryOnStatus = opts.retryOnStatus ?? ((s: number) => s >= 500);
  const host = hostOf(url);
  return withRetry(
    async (attempt) => {
      const signal =
        opts.timeoutMs !== undefined ? AbortSignal.timeout(opts.timeoutMs) : init.signal;
      const res = await fetch(url, { ...init, ...(signal === undefined ? {} : { signal }) });
      if (retryOnStatus(res.status) && attempt <= (opts.retries ?? 1)) {
        // 末次尝试不再抛:原样交调用方按状态判(429 → RateLimitedError / 非 2xx → 失败)
        await res.body?.cancel().catch(() => {}); // 放掉连接再退避
        throw new CrawlHttpError(res.status);
      }
      return res;
    },
    opts,
    host,
  );
}
