/**
 * 电报流入库编排(M7 批③b,arch/02 §3-§4):
 * 每日上限 → 适配器拉取 → content_hash 去重(先查后写,P2002 兜底并发)→
 * 屏蔽词/启发式过滤(命中 hidden + filter_hit 供观测)→ 规则截断摘要 → 落库
 * → 可见新条入轻解读队列(M12 批③ summarize;就绪整轮 resolve 一次)。
 * 来源侧每轮推进 lastRunAt/nextRunAt,连续失败 ≥3 → status=error;
 * 失败经 crawl-error 翻译根因后上抛(「[渠道 名 #id] 根因」入 BullMQ
 * failedReason = 后台采集总览「最近错误」的数据源)。
 */
import { isP2002, prisma } from "../db";
import { logger } from "../logger";
import { CRAWL_JOB_SOURCE, getQueue, QUEUE_CRAWLER } from "../queue";

import { fetchSourceItems, RateLimitedError, type AdapterItem } from "./adapters";
import { runCommunitySourceCrawl } from "../insight/community/crawl";
import { runLeaderboardSourceCrawl } from "../leaderboard/crawl";
import { runPricingSourceCrawl } from "../pricing/source-registry";
import { runVendorSourceCrawl } from "../insight/vendor/crawl";
import { TELEGRAM_STATUS_HIDDEN, TELEGRAM_STATUS_VISIBLE, type BlocklistScope } from "./constants";
import {
  CRAWL_MAX_CONSECUTIVE_FAILS,
  CRAWL_SOURCE_STATUS_DEGRADED,
  CRAWL_SOURCE_STATUS_ERROR,
  CRAWL_SOURCE_STATUS_HEALTHY,
  CRAWL_SOURCE_TYPE_COMMUNITY,
  CRAWL_SOURCE_TYPE_LEADERBOARD,
  CRAWL_SOURCE_TYPE_PRICING,
  CRAWL_SOURCE_TYPE_SOCIAL_VIDEO,
  CRAWL_SOURCE_TYPE_VENDOR,
} from "../collect/constants";
import { classifyCrawlError, labelCrawlError } from "../collect/crawl-errors";
import { CRAWL_MAX_ITEMS_PER_RUN } from "./constants";
import {
  matchBlocklist,
  matchHeuristics,
  matchesIncludeKeywords,
  parseIncludeKeywords,
  type BlocklistWord,
  type FilterHit,
} from "./filter";
import { describeCrawlError } from "./crawl-error";
import { canonicalUrl, contentHash, decodeHtmlEntities, truncateSummary } from "./normalize";
import { tryConsumeDailyQuota } from "./rate-limit";
import { isSummarizeReady, markPendingAndEnqueueSummarize } from "./summarize-text";

/** 单来源单轮采集结果(worker 日志与后台台账观测字段) */
export interface CrawlOutcome {
  sourceId: number;
  /** 渠道名(台账/运行日志据此认源;源不存在/停用时不带) */
  sourceName?: string;
  fetched: number;
  /** 可见落库 */
  inserted: number;
  /** 命中过滤以 hidden 落库 */
  filtered: number;
  /** 主题准入不命中跳过(M14:includeKeywords 非空的渠道),不入库 */
  topicSkipped: number;
  /** hash 重复跳过 */
  duplicated: number;
  skippedDailyCap: boolean;
  /** 供应方限频(429)跳过,不记失败 */
  rateLimited: boolean;
}

type IngestVerdict = "inserted" | "filtered" | "duplicated";

function nextRunAt(intervalMin: number, from: Date): Date {
  return new Date(from.getTime() + intervalMin * 60_000);
}

/** 单条入库:去重 → 过滤 → 摘要 → 落库;命中过滤也落库(hidden),供后台观测误杀。
 * 可见新条 + summarize 就绪 → 入轻解读队列(M12 批③;入队失败不拖垮采集轮) */
async function ingestItem(
  sourceId: number,
  item: AdapterItem,
  words: readonly BlocklistWord[],
  summarizeReady: boolean,
): Promise<IngestVerdict> {
  // 实体解码先行(2026-10-09 验收反馈问题3):feed 双重转义致标题残留
  // &#8217; 类数字实体,入库/去重/过滤/摘要统一用解码后的归一形态
  const title = decodeHtmlEntities(item.title).trim();
  const summaryCandidate = decodeHtmlEntities(item.summaryCandidate ?? "").trim();
  const url = canonicalUrl(item.url);
  const hash = contentHash(title, url);

  const exists = await prisma.telegram.findUnique({
    where: { contentHash: hash },
    select: { id: true },
  });
  if (exists) return "duplicated";

  const summary = truncateSummary(summaryCandidate || title);
  const hit: FilterHit | null =
    matchBlocklist(title, summary, words) ?? matchHeuristics(title, summaryCandidate);

  try {
    const created = await prisma.telegram.create({
      data: {
        sourceId,
        title,
        summary,
        url,
        publishedAt: item.publishedAt,
        contentHash: hash,
        status: hit ? TELEGRAM_STATUS_HIDDEN : TELEGRAM_STATUS_VISIBLE,
        filterHit: hit?.rule ?? null,
      },
      select: { id: true },
    });
    if (hit) return "filtered";
    // 可见新条 + summarize 就绪 → 入轻解读队列(pending→入队→回滚由 ai-shared 单点保证;
    // 失败不拖垮采集轮,存量由 ai-backfill-tick 5min 补扫兜底)
    if (summarizeReady) {
      try {
        await markPendingAndEnqueueSummarize(created.id);
      } catch (err) {
        logger.warn({
          event: "crawler.summarize_enqueue_failed",
          telegramId: created.id.toString(),
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return "inserted";
  } catch (err) {
    if (isP2002(err)) return "duplicated"; // 并发轮次抢先落库
    throw err;
  }
}

/** 单来源采集一轮(worker「crawl」job 入口);来源不存在/停用直接空结果 */
export async function crawlSource(sourceId: number): Promise<CrawlOutcome> {
  const source = await prisma.crawlSource.findUnique({ where: { id: sourceId } });
  const outcome: CrawlOutcome = {
    sourceId,
    fetched: 0,
    inserted: 0,
    filtered: 0,
    topicSkipped: 0,
    duplicated: 0,
    skippedDailyCap: false,
    rateLimited: false,
  };
  if (!source || !source.enabled) return outcome;
  outcome.sourceName = source.name;

  const now = new Date();

  // 每日上限:超限只顺延本轮不计失败(护栏非错误;计数已 INCR,多计 1 次无碍)
  if (source.dailyMaxRequests != null) {
    const allowed = await tryConsumeDailyQuota(source.id, source.dailyMaxRequests);
    if (!allowed) {
      outcome.skippedDailyCap = true;
      await prisma.crawlSource.update({
        where: { id: source.id },
        data: { lastRunAt: now, nextRunAt: nextRunAt(source.crawlIntervalMin, now) },
      });
      logger.warn({ event: "crawler.daily_cap_skip", sourceId: source.id, name: source.name });
      return outcome;
    }
  }

  try {
    // 牌价渠道(M56 批B:type=pricing,config.pricingKey 路由解析器):
    // 取数+解析+落库在 source-registry 收敛,失败抛错走下方通用 catch
    // (consecutiveFails/健康度);抛错前该源旧数据已打「待复核」标
    if (source.type === CRAWL_SOURCE_TYPE_PRICING) {
      const r = await runPricingSourceCrawl(source, now);
      if (!r.ok) throw new Error(r.error ?? "pricing 源失败");
      outcome.fetched = r.fetched;
    } else if (source.type === CRAWL_SOURCE_TYPE_VENDOR) {
      // 厂商动态(M58 批②):取数+快照+逐条入事件抽取队列收敛在
      // insight/vendor/crawl;抽取失败不回写本表健康度(方案 §5.2 失败隔离)
      const r = await runVendorSourceCrawl(source, now);
      outcome.fetched = r.fetched;
    } else if (source.type === CRAWL_SOURCE_TYPE_LEADERBOARD) {
      // 榜单(M58 批③):取数+快照+按日 upsert 收敛在 leaderboard/crawl;
      // 失败不写空数据,读侧据「数据截至」降级(方案 §6.1)
      const r = await runLeaderboardSourceCrawl(source, now);
      outcome.fetched = r.fetched;
    } else if (source.type === CRAWL_SOURCE_TYPE_COMMUNITY) {
      // 社区需求语料(M58 批④):取数+快照+L0 准入+日预算收敛在
      // insight/community/crawl,条目入洞察信号池而非电报流
      const r = await runCommunitySourceCrawl(source, now);
      outcome.fetched = r.fetched;
    } else {
      const items = await fetchSourceItems(source.type, source.url, source.config ?? undefined);
      outcome.fetched = items.length;

      const words: BlocklistWord[] = (
        await prisma.blocklist.findMany({
          where: { enabled: true },
          select: { word: true, scope: true },
        })
      ).map((w) => ({ word: w.word, scope: w.scope as BlocklistScope }));
      // 主题准入(M14):全站源经 config.includeKeywords 限定 AI 相关条目才入库,解析一轮
      const includeKeywords = parseIncludeKeywords(source.config);
      // summarize 就绪整轮 resolve 一次(镜像 ingest-video 的 interpretReady,省逐条双查)
      const summarizeReady = await isSummarizeReady();
      for (const item of items.slice(0, CRAWL_MAX_ITEMS_PER_RUN)) {
        // 主题外直接跳过(查重/落库都不做;观测走 topicSkipped 计数;
        // 准入匹配同用解码后形态,与 ingestItem 口径一致)
        if (
          !matchesIncludeKeywords(
            decodeHtmlEntities(item.title),
            decodeHtmlEntities(item.summaryCandidate ?? ""),
            includeKeywords,
          )
        ) {
          outcome.topicSkipped += 1;
          continue;
        }
        outcome[await ingestItem(source.id, item, words, summarizeReady)] += 1;
      }
    } // end else(非 pricing 常规条目管线)

    await prisma.crawlSource.update({
      where: { id: source.id },
      data: {
        lastRunAt: now,
        nextRunAt: nextRunAt(source.crawlIntervalMin, now),
        consecutiveFails: 0,
        status: CRAWL_SOURCE_STATUS_HEALTHY,
      },
    });
    return outcome;
  } catch (err) {
    // 供应方限频(如机器之心免费档 1 次/60min):非渠道故障,不记失败只顺延
    // (类型实例与 [分类]=限频 同判——牌价 429 经编排层包装后只剩分类可依)
    if (err instanceof RateLimitedError || classifyCrawlError(err) === "rate-limited") {
      await prisma.crawlSource.update({
        where: { id: source.id },
        data: { lastRunAt: now, nextRunAt: nextRunAt(source.crawlIntervalMin, now) },
      });
      outcome.rateLimited = true;
      logger.warn({ event: "crawler.rate_limited", sourceId: source.id, name: source.name });
      return outcome;
    }
    const fails = source.consecutiveFails + 1;
    await prisma.crawlSource.update({
      where: { id: source.id },
      data: {
        lastRunAt: now,
        nextRunAt: nextRunAt(source.crawlIntervalMin, now),
        consecutiveFails: fails,
        status:
          fails >= CRAWL_MAX_CONSECUTIVE_FAILS
            ? CRAWL_SOURCE_STATUS_ERROR
            : CRAWL_SOURCE_STATUS_DEGRADED,
      },
    });
    // 结构化日志先记(渠道/根因/分类/连败数,事件不含 URL 防 token 泄漏),再包装上抛:
    // undici "fetch failed" 原文无渠道无根因,BullMQ failedReason 与后台「最近错误」
    // 都吃这段人话(2026-10-07 验收反馈问题1);分类前缀让巡检一眼分清
    // 「网络瞬态等自愈」还是「疑似改版要人修」(2026-12-22 L0)
    const reason = describeCrawlError(err);
    const failClass = classifyCrawlError(err);
    logger.warn({
      event: "crawler.source_failed",
      sourceId: source.id,
      name: source.name,
      type: source.type,
      fails,
      failClass,
      reason: reason.slice(0, 200),
    });
    throw new Error(`[渠道 ${source.name} #${source.id}] ${labelCrawlError(err, reason)}`, {
      cause: err,
    });
  }
}

/** worker「tick」入口(每 60s):扫描到期来源逐源入队,失败隔离在单源 job。
 * 平台行(type=social-video)自身不调度——Cookie 池/开关载体,视频博主扫
 * social_account 走 ingest-video#enqueueDueVideoAccounts(worker tick 同拍调)。 */
export async function crawlDueSources(): Promise<{ due: number }> {
  const due = await prisma.crawlSource.findMany({
    where: {
      enabled: true,
      type: { not: CRAWL_SOURCE_TYPE_SOCIAL_VIDEO },
      OR: [{ nextRunAt: null }, { nextRunAt: { lte: new Date() } }],
    },
    select: { id: true, name: true, nextRunAt: true },
    orderBy: { id: "asc" },
  });
  const queue = getQueue(QUEUE_CRAWLER);
  for (const source of due) {
    // jobId 锚定到期时刻:同源同轮重复入队被 BullMQ 幂等挡掉;
    // sourceName 随 data 过境——后台「最近错误」免查库直显渠道
    await queue.add(
      CRAWL_JOB_SOURCE,
      { sourceId: source.id, sourceName: source.name },
      {
        jobId: `crawl-${source.id}-${source.nextRunAt?.getTime() ?? 0}`,
        removeOnComplete: 200,
        removeOnFail: 200,
      },
    );
  }
  return { due: due.length };
}
