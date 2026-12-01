/**
 * 任务运行台账包装(验收二批③):在 worker/index 装配处统一包裹处理器——
 * 落账白名单内的周期/手动批任务先落 running 行再执行,终态回写(挂死 =
 * running 停留,健康页 1h 阈值即报;进程崩溃残留由日清批 24h 代收口)。
 * 台账是可观测性旁路:写失败只打事件,不拦任务本身。
 * 不入账:纯 tick 心跳(crawler/github/stats-flush/pay-sweep,每分钟噪音,工作
 * 单元在各自台账有账)与请求驱动单元任务(解读/转存/生图/SEO/分发/邮件,量级
 * 大且逐单元在业务表留痕)。embed-reconcile 属准心跳(96 次/日,多为空转),亦不落。
 */
import type { Job, Processor } from "bullmq";

import { createJobRun, finishJobRun } from "../src/lib/jobs/runlog";
import { logError } from "../src/lib/logger";
import {
  AI_INDEX_JOB_DAILY_AGGREGATE,
  AI_INDEX_JOB_ECI_FETCH,
  COVER_JOB_TEMP_SWEEP,
  CRAWL_JOB_AI_BACKFILL,
  CRAWL_JOB_SOURCE,
  DB_BACKUP_JOB_RUN,
  DISCOVERY_JOB_BILI,
  DISCOVERY_JOB_HOTWORDS,
  INSIGHT_JOB_DAILY,
  INSIGHT_JOB_EMBED,
  INSIGHT_JOB_FETCH,
  INSIGHT_JOB_LABEL,
  LEADERBOARD_JOB_FX_REFRESH,
  PAY_JOB_DAILY_AUDIT,
  QUEUE_COVER_GEN,
  QUEUE_CRAWLER,
  QUEUE_AI_INDEX,
  QUEUE_DB_BACKUP,
  QUEUE_DISCOVERY,
  QUEUE_INSIGHT,
  QUEUE_MEDIA_AUDIT,
  QUEUE_PAY_RECONCILE,
  QUEUE_STATS,
  STATS_JOB_AGENT_PURGE,
  STATS_JOB_GEO_WEEKLY,
  STATS_JOB_PURGE,
  STATS_JOB_RUN_PURGE,
  STATS_JOB_USAGE_PURGE,
  QUEUE_WECHAT_MP,
} from "../src/lib/queue";
import { WECHAT_MP_JOB_PURGE } from "../src/lib/channel/wechat-mp/constants";

/** 落账白名单(queue/jobName,约 900 行/日;读侧标签映射 src/lib/jobs/runlog-admin 同批维护) */
const JOB_RUN_LOGGED: ReadonlySet<string> = new Set([
  `${QUEUE_INSIGHT}/${INSIGHT_JOB_FETCH}`,
  `${QUEUE_INSIGHT}/${INSIGHT_JOB_DAILY}`,
  `${QUEUE_INSIGHT}/${INSIGHT_JOB_LABEL}`,
  `${QUEUE_INSIGHT}/${INSIGHT_JOB_EMBED}`,
  `${QUEUE_DISCOVERY}/${DISCOVERY_JOB_HOTWORDS}`,
  `${QUEUE_DISCOVERY}/${DISCOVERY_JOB_BILI}`,
  `${QUEUE_DB_BACKUP}/${DB_BACKUP_JOB_RUN}`,
  `${QUEUE_MEDIA_AUDIT}/audit`, // 媒体体检 job name 无常量(worker/schedules 内联 "audit")
  `${QUEUE_PAY_RECONCILE}/${PAY_JOB_DAILY_AUDIT}`,
  `${QUEUE_STATS}/${STATS_JOB_PURGE}`,
  `${QUEUE_STATS}/${STATS_JOB_USAGE_PURGE}`,
  `${QUEUE_STATS}/${STATS_JOB_AGENT_PURGE}`,
  `${QUEUE_STATS}/${STATS_JOB_RUN_PURGE}`,
  // GEO 周报(周 1 行;抽样闭环的出口,失败要在计划页可见)
  `${QUEUE_STATS}/${STATS_JOB_GEO_WEEKLY}`,
  `${QUEUE_COVER_GEN}/${COVER_JOB_TEMP_SWEEP}`,
  `${QUEUE_CRAWLER}/${CRAWL_JOB_AI_BACKFILL}`,
  // 单渠道抓取(2026-10-30 E2E:手动/定时采集原先只在 worker stdout 留痕,
  // 后台「采集日志」看不到;约 500 行/日,30 天日清内可接受)
  `${QUEUE_CRAWLER}/${CRAWL_JOB_SOURCE}`,
  // 榜单展示汇率日采(M63 v2.1;日 1 行,失败也要在计划页可见)
  `${QUEUE_CRAWLER}/${LEADERBOARD_JOB_FX_REFRESH}`,
  // 公众号明细清理(M66;日 1 行,清理失败要在计划页可见)
  `${QUEUE_WECHAT_MP}/${WECHAT_MP_JOB_PURGE}`,
  // AI 智能指数(M79+):日 2 行,失败要在计划页可见(上游包坏/闸门拒收都在这)
  `${QUEUE_AI_INDEX}/${AI_INDEX_JOB_ECI_FETCH}`,
  `${QUEUE_AI_INDEX}/${AI_INDEX_JOB_DAILY_AGGREGATE}`,
]);

/** 手动触发判别:各触发入口 jobId 统一带 -manual-(insight/discovery 触发路由、
 * github-sync 手动、embed 对账/db-backup 运维脚本);BullMQ job scheduler 的
 * cron job id 为 repeat: 前缀,天然不撞。 */
export function jobRunTrigger(job: Pick<Job, "id">): "cron" | "manual" {
  return typeof job.id === "string" && job.id.includes("-manual-") ? "manual" : "cron";
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 终态回写兜底:失败只打事件(台账不能反过来影响任务结果) */
async function safeFinish(
  runId: bigint,
  status: "success" | "failed",
  meta: { summary?: unknown; error?: string; durationMs?: number },
): Promise<void> {
  try {
    await finishJobRun(runId, status, meta);
  } catch (e) {
    logError("jobrun.finish_failed", { runId: String(runId), error: errMsg(e) });
  }
}

export function withJobRunLog(queue: string, processor: Processor): Processor {
  return async (job) => {
    if (!JOB_RUN_LOGGED.has(`${queue}/${job.name}`)) return processor(job);
    const startedMs = Date.now();
    let runId: bigint | null = null;
    try {
      runId = await createJobRun({ queue, jobName: job.name, trigger: jobRunTrigger(job) });
    } catch (e) {
      logError("jobrun.create_failed", { queue, job: job.name, error: errMsg(e) });
    }
    let result: unknown;
    try {
      result = await processor(job);
    } catch (e) {
      if (runId !== null) {
        await safeFinish(runId, "failed", {
          error: errMsg(e),
          durationMs: Date.now() - startedMs,
        });
      }
      throw e;
    }
    if (runId !== null) {
      await safeFinish(runId, "success", { summary: result, durationMs: Date.now() - startedMs });
    }
    return result;
  };
}
