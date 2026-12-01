/**
 * 引用抽样实验的服务端(GEO 第 3 周批):抽样单、判定、落表与汇总。
 *
 * 流程:抽样单(问题 × 平台 + 判定锚) → 人工/agent 在各平台问一遍、收答案 →
 * 贴回答案 → 服务端判定(judgeAnswer)→ 落 stats_geo_citation_check → 周报汇总。
 *
 * 判定锚**现算**:取该模型当天的牌价事实(价文本 + 基准档是不是全档最低价),
 * 不写死期望值——数据变了锚跟着变,不会拿一份过期期望去判新答案。
 */
import { prisma } from "@/lib/db";
import { buildQuoteFacts, priceText } from "@/lib/pricing/facts";
import { listModelPage } from "@/lib/pricing/model-page-read";

import { judgeAnswer, type AnswerAnchors, type CitationJudge } from "./citation-judge";
import { SAMPLING_PLATFORMS, SAMPLING_QUESTIONS, type SamplingQuestion } from "./sampling";

/** 一道题在抽样单里的一行 */
export interface SampleSheetRow {
  questionId: string;
  question: string;
  /** 覆盖的数据形态 */
  shape: SamplingQuestion["shape"];
  /** 判定锚(问题无锚时 null —— 比价类问题只判被引没被引) */
  anchors: AnswerAnchors | null;
  /** 锚的人话说明(判定人看的) */
  anchorText: string | null;
}

/** 一条待记录的抽样结果 */
export interface CheckInput {
  questionId: string;
  platform: string;
  /** 平台给出的答案原文 */
  answer: string;
}

export interface CheckResult {
  judge: CitationJudge;
  /** 是否落库(问题不存在/平台不认识则 false) */
  saved: boolean;
  /** 落库说明 */
  message: string;
}

/** 问题的判定锚:取该模型当天的牌价事实 */
async function anchorsOf(slug: string): Promise<{ anchors: AnswerAnchors; text: string } | null> {
  const page = await listModelPage(slug);
  if (page === null || page.primary === null) return null;
  const facts = buildQuoteFacts(page.primary);
  const row = page.primary;
  const prices = facts.tokenPriced
    ? [
        priceText(facts.inputPrice, facts.currency, facts.priceUnit),
        priceText(facts.outputPrice, facts.currency, facts.priceUnit),
      ]
    : [priceText(facts.entryPrice, facts.currency, facts.priceUnit)];
  const kept = prices.filter((p): p is string => p !== null);
  if (kept.length === 0) return null;
  // 基准档是不是全档最低价:有档位且存在比行价更低的档 → 不是地板,
  // 此时答案把我们的数说成「起价/最低价」即口径错引
  const tierPrices = row.tiers
    .map((t) => (facts.tokenPriced ? t.inputPrice : t.outputPrice))
    .filter((v): v is number => v !== null);
  const basisIsFloor =
    facts.tokenPriced ||
    tierPrices.length === 0 ||
    Math.min(...tierPrices) >= (facts.entryPrice ?? Number.POSITIVE_INFINITY);
  return {
    anchors: { priceTexts: kept, basisIsFloor },
    text: `${kept.join(" / ")} · ${facts.basisText}`,
  };
}

/** 本周抽样单:问题 × 平台(锚现算;锚算不出来的题只判被引) */
export async function buildSampleSheet(): Promise<SampleSheetRow[]> {
  const rows: SampleSheetRow[] = [];
  for (const q of SAMPLING_QUESTIONS) {
    const anchor = q.modelSlug === null ? null : await anchorsOf(q.modelSlug);
    rows.push({
      questionId: q.id,
      question: q.question,
      shape: q.shape,
      anchors: anchor?.anchors ?? null,
      anchorText: anchor?.text ?? null,
    });
  }
  return rows;
}

/** 记录一条抽样结果(判定 + 落表);同题同平台同日覆盖重跑 */
export async function recordCheck(input: CheckInput): Promise<CheckResult> {
  const question = SAMPLING_QUESTIONS.find((q) => q.id === input.questionId);
  if (question === undefined) {
    return {
      judge: {
        cited: false,
        citedUrl: null,
        competitorCited: null,
        correct: null,
        reason: "问题不存在",
      },
      saved: false,
      message: "问题不存在",
    };
  }
  if (!SAMPLING_PLATFORMS.some((p) => p.key === input.platform)) {
    return {
      judge: {
        cited: false,
        citedUrl: null,
        competitorCited: null,
        correct: null,
        reason: "平台不认识",
      },
      saved: false,
      message: "平台不认识",
    };
  }
  const anchor = question.modelSlug === null ? null : await anchorsOf(question.modelSlug);
  const judge = judgeAnswer(
    input.answer,
    anchor?.anchors ?? { priceTexts: [], basisIsFloor: true },
  );
  const sampleDate = new Date();
  sampleDate.setUTCHours(0, 0, 0, 0);
  await prisma.$transaction([
    prisma.statsGeoCitationCheck.deleteMany({
      where: { sampleDate, platform: input.platform, question: question.question },
    }),
    prisma.statsGeoCitationCheck.create({
      data: {
        sampleDate,
        platform: input.platform,
        question: question.question,
        cited: judge.cited ? 1 : 0,
        citedUrl: judge.citedUrl,
        correct: judge.correct === null ? null : judge.correct ? 1 : 0,
        competitorCited: judge.competitorCited,
        note: judge.reason,
      },
    }),
  ]);
  return { judge, saved: true, message: judge.reason };
}

/** 汇总(周报用):窗口内的被引率、错引率、竞品与逐题明细 */
export interface CitationSummary {
  /** 记录条数 */
  total: number;
  /** 被引条数 */
  cited: number;
  /** 被引且判定过的条数 */
  judged: number;
  /** 被引但说错的条数 */
  wrong: number;
  /** 被引率(0-1) */
  citeRate: number;
  /** 错引率(0-1,分母=判定过的条数) */
  wrongRate: number;
  /** 逐条明细 */
  items: Array<{
    platform: string;
    question: string;
    cited: boolean;
    correct: boolean | null;
    citedUrl: string | null;
    competitorCited: string | null;
    note: string | null;
  }>;
}

/** 窗口起点(UTC 日界往前推 n 天) */
function sinceDate(days: number): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - Math.max(0, days - 1));
  return d;
}

/** 汇总窗口内的抽样结果 */
export async function summarizeChecks(days = 7): Promise<CitationSummary> {
  const rows = await prisma.statsGeoCitationCheck.findMany({
    where: { sampleDate: { gte: sinceDate(days) } },
    orderBy: [{ sampleDate: "desc" }, { platform: "asc" }],
  });
  const cited = rows.filter((r) => r.cited === 1).length;
  const judged = rows.filter((r) => r.correct !== null).length;
  const wrong = rows.filter((r) => r.correct === 0).length;
  return {
    total: rows.length,
    cited,
    judged,
    wrong,
    citeRate: rows.length === 0 ? 0 : cited / rows.length,
    wrongRate: judged === 0 ? 0 : wrong / judged,
    items: rows.map((r) => ({
      platform: r.platform,
      question: r.question,
      cited: r.cited === 1,
      correct: r.correct === null ? null : r.correct === 1,
      citedUrl: r.citedUrl,
      competitorCited: r.competitorCited,
      note: r.note,
    })),
  };
}
