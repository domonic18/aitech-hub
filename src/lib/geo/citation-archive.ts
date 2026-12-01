/**
 * 公开引用档案页(/cite/,GEO ⑯)的读侧:引用格式示例 + 被引证据 + agent 取数统计。
 *
 * 公开口径(2026-12-01 站长拍板):被引证据只放正面样本(cited=1 且说法 correct=1
 * 才公开)——错引率与未被引样本只在后台/周报,不给自己埋负面素材;agent 统计只计
 * 命名爬虫(unknown-agent 是长尾噪音,不进公开面)。取数口径与后台同一读侧
 * (queries-agent / citation-check 同表),公开层只做过滤与聚合,不另立真相。
 *
 * 所有 DB 读包 prerenderSafe:本页 ISR 但构建期被静态预渲染,CI 构建无库
 * (arch/07-frontend §1);运行期错误照常上抛,不静默吞。
 */
import { prerenderSafe } from "@/lib/prerender-safe";
import { getV1Model } from "@/lib/v1/queries";
import { summarizeAgentUsage } from "@/lib/stats/queries-agent";
import { prisma } from "@/lib/db";

/** 正面被引样本(公开档案的证据行) */
export interface CitationEvidence {
  platform: string;
  question: string;
  /** 被引的我们的 URL(原样展示,带不带 ?c=ai 均可) */
  citedUrl: string | null;
  sampleDate: string;
}

/** agent 取数公开统计(近 N 天聚合) */
export interface AgentUsagePublic {
  days: number;
  /** 命名 agent 取数总次数 */
  totalPv: number;
  /** 命名 agent 家数 */
  agentCount: number;
  /** 按面分布(牌价页/pricing_api/pricing_mcp/index_api/post_md/geo) */
  surfaces: Array<{ surface: string; pv: number }>;
  /** 取数最多的命名 agent(≤6;unknown-agent 不进公开面) */
  topAgents: Array<{ agent: string; pv: number }>;
}

/** 逐字可抄引用示例(现算不写死:口径措辞唯一真相源在 facts.ts) */
export interface CitationExample {
  displayName: string;
  citation: string;
  dataAsOf: string;
}

/** 被引且说对的样本(公开面只放正面证据;窗口不限——档案是累计证据) */
export async function listPositiveCitations(limit = 12): Promise<CitationEvidence[]> {
  return prerenderSafe("geo.citation_archive.positive", [], async () => {
    const rows = await prisma.statsGeoCitationCheck.findMany({
      where: { cited: 1, correct: 1 },
      orderBy: [{ sampleDate: "desc" }, { platform: "asc" }],
      take: Math.max(1, limit),
      select: { platform: true, question: true, citedUrl: true, sampleDate: true },
    });
    return rows.map((r) => ({
      platform: r.platform,
      question: r.question,
      citedUrl: r.citedUrl,
      sampleDate: r.sampleDate.toISOString().slice(0, 10),
    }));
  });
}

/** agent 取数公开统计:同一读侧 summarizeAgentUsage,过滤长尾并聚合 */
export async function agentFetchPublic(days = 7): Promise<AgentUsagePublic> {
  return prerenderSafe(
    "geo.citation_archive.agent_usage",
    { days, totalPv: 0, agentCount: 0, surfaces: [], topAgents: [] },
    async () => {
      const rows = await summarizeAgentUsage(days);
      const named = rows.filter((r) => r.agent !== "unknown-agent");
      const bySurface = new Map<string, number>();
      const byAgent = new Map<string, number>();
      let totalPv = 0;
      for (const r of named) {
        totalPv += r.pv;
        bySurface.set(r.surface, (bySurface.get(r.surface) ?? 0) + r.pv);
        byAgent.set(r.agent, (byAgent.get(r.agent) ?? 0) + r.pv);
      }
      const toRows = (m: Map<string, number>) =>
        [...m.entries()].map(([k, pv]) => ({ key: k, pv })).sort((a, b) => b.pv - a.pv);
      return {
        days,
        totalPv,
        agentCount: byAgent.size,
        surfaces: toRows(bySurface).map((r) => ({ surface: r.key, pv: r.pv })),
        topAgents: toRows(byAgent)
          .slice(0, 6)
          .map((r) => ({ agent: r.key, pv: r.pv })),
      };
    },
  );
}

/** 逐字可抄引用示例:取旗舰模型现算(口径与事实卡一字不差);缺行返回 null */
export async function currentCitationExample(): Promise<CitationExample | null> {
  return prerenderSafe("geo.citation_archive.example", null, async () => {
    const data = await getV1Model("deepseek-v3-2");
    if (data === null) return null;
    return {
      displayName: data.model.display_name,
      citation: data.model.citation,
      dataAsOf: data.model.data_as_of,
    };
  });
}
