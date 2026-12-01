/**
 * GEO 周报(GEO 第 3 周批):抽样结果 + agent 取数 + 扩源缺口 → 飞书卡片。
 *
 * 为什么每周发一张卡:外部引用**零观测**,唯一能发现「口径被说错」的是抽样;
 * 抽样结果没人看就等于没做。这张卡是抽样闭环的出口,也是护栏(错引率)的
 * 唯一报警面。
 *
 * 三段内容:
 * - **引用抽样**:被引率 / 错引率(护栏 <5%)/ 逐条未判明细;
 * - **agent 取数**:谁在抓我们的机器面(按面 × agent);
 * - **扩源缺口**:agent 抓了但我们没有的型号 Top(采集 backlog 的入口)。
 */
import { sendFeishuChatMessage } from "@/lib/channel/feishu/client";
import { getFeishuAlertRuntimeConfig } from "@/lib/channel/feishu/config";
import { logger } from "@/lib/logger";
import {
  listTopMissingEntities,
  summarizeAgentUsage,
  type AgentUsageRow,
  type MissingEntityRow,
} from "@/lib/stats/queries-agent";

import { summarizeChecks, type CitationSummary } from "./citation-check";
import { SAMPLING_PLATFORM_LABELS } from "./sampling";

/** 错引率护栏:超过即提醒修口径(口径冗余优先于加曝光) */
export const WRONG_RATE_GUARD = 0.05;

export interface WeeklyReport {
  windowDays: number;
  citation: CitationSummary;
  agentUsage: AgentUsageRow[];
  missing: MissingEntityRow[];
}

/** 汇总窗口内的三段数据 */
export async function buildWeeklyReport(days = 7): Promise<WeeklyReport> {
  const [citation, agentUsage, missing] = await Promise.all([
    summarizeChecks(days),
    summarizeAgentUsage(days),
    listTopMissingEntities(days, 5),
  ]);
  return { windowDays: days, citation, agentUsage, missing };
}

function pct(v: number): string {
  return `${(v * 100).toFixed(0)}%`;
}

/** 飞书卡片 JSON(interactive) */
export function renderWeeklyCard(report: WeeklyReport): string {
  const { citation, agentUsage, missing, windowDays } = report;
  const lines: string[] = [];

  lines.push(`**引用抽样(近 ${windowDays} 天)**`);
  if (citation.total === 0) {
    lines.push("- 本窗口无抽样记录 —— 请在后台「引用抽样」跑一轮(没抽样就没有护栏)");
  } else {
    lines.push(`- 样本 ${citation.total} 条,被引 ${citation.cited} 条(${pct(citation.citeRate)})`);
    lines.push(
      `- 判定 ${citation.judged} 条中错引 ${citation.wrong} 条(${pct(citation.wrongRate)})`,
    );
    if (citation.wrongRate > WRONG_RATE_GUARD) {
      lines.push(`- ⚠️ 错引率超过护栏 ${pct(WRONG_RATE_GUARD)}:先修口径冗余,再加曝光`);
    }
    const uncited = citation.items.filter((i) => !i.cited).slice(0, 3);
    if (uncited.length > 0) {
      lines.push("- 未被引示例:" + uncited.map((i) => i.question).join(" / "));
    }
  }

  lines.push("");
  lines.push(`**agent 取数(近 ${windowDays} 天)**`);
  if (agentUsage.length === 0) {
    lines.push("- 无记录(命名爬虫抓维度页才会入账)");
  } else {
    for (const r of agentUsage.slice(0, 5)) {
      lines.push(`- ${r.surface} · ${r.agent}:${r.pv} 次(未收录 ${r.notFoundPv})`);
    }
  }

  lines.push("");
  lines.push("**扩源缺口(agent 抓了但我们没有)**");
  if (missing.length === 0) {
    lines.push("- 无");
  } else {
    for (const m of missing) {
      lines.push(`- ${m.entityKind} ${m.entityKey}:${m.pv} 次`);
    }
  }

  const elements: unknown[] = [{ tag: "div", text: { tag: "lark_md", content: lines.join("\n") } }];
  return JSON.stringify({
    config: { wide_screen_mode: true },
    header: {
      title: { tag: "plain_text", content: "GEO 周报 · 引用抽样与 agent 取数" },
      template: "blue",
    },
    elements,
  });
}

/**
 * 跑一次周报并推飞书。
 *
 * 纪律:通知是旁路——未配置/未启用/发送失败都只记日志,不抛(周报挂了不该拖垮
 * worker 队列)。返回体给 job_run 记摘要。
 */
export async function runGeoWeeklyReport(days = 7): Promise<{
  sent: boolean;
  samples: number;
  citeRate: number;
  wrongRate: number;
  error: string | null;
}> {
  const report = await buildWeeklyReport(days);
  const cfg = await getFeishuAlertRuntimeConfig();
  if (!cfg || !cfg.enabled) {
    logger.info({ event: "geo.weekly_report.skipped", reason: "feishu_not_configured" });
    return {
      sent: false,
      samples: report.citation.total,
      citeRate: report.citation.citeRate,
      wrongRate: report.citation.wrongRate,
      error: null,
    };
  }
  const r = await sendFeishuChatMessage(cfg, "interactive", renderWeeklyCard(report));
  if (!r.ok) logger.warn({ event: "geo.weekly_report.failed", error: r.error });
  logger.info({
    event: "geo.weekly_report.sent",
    sent: r.ok,
    samples: report.citation.total,
    cited: report.citation.cited,
    wrong: report.citation.wrong,
    missingEntities: report.missing.length,
  });
  return {
    sent: r.ok,
    samples: report.citation.total,
    citeRate: report.citation.citeRate,
    wrongRate: report.citation.wrongRate,
    error: r.error,
  };
}

/** 平台中文标签(周报明细用) */
export function platformLabel(key: string): string {
  return SAMPLING_PLATFORM_LABELS[key] ?? key;
}
