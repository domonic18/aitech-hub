/**
 * agent 取数台账的查询侧(GEO 第 3 周批):周报与扩源 backlog 的读入口。
 *
 * 两条读法:
 * - summarizeAgentUsage:按面 × agent 的抓取量与未收录量(「谁在抓、我们缺什么」);
 * - listTopMissingEntities:未收录实体 Top(404 最多的模型/厂商)——扩源 backlog 的
 *   唯一来源:agent 拉了却没有,说明我们在牌价面缺这一款。
 */
import { prisma } from "@/lib/db";

export interface AgentUsageRow {
  surface: string;
  agent: string;
  /** 抓取总量 */
  pv: number;
  /** 其中未收录(404)的量 */
  notFoundPv: number;
}

export interface MissingEntityRow {
  entityKind: string;
  entityKey: string;
  /** 未收录抓取次数 */
  pv: number;
}

/** 窗口起点(北京时间日界往前推 n 天)→ DB 日期 */
function sinceDate(days: number): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - Math.max(0, days - 1));
  return d;
}

/** 按面 × agent 汇总窗口内抓取量与未收录量 */
export async function summarizeAgentUsage(days = 7): Promise<AgentUsageRow[]> {
  const rows = await prisma.statsAgentDaily.findMany({
    where: { statDate: { gte: sinceDate(days) } },
    select: { surface: true, agent: true, pv: true, statusClass: true },
  });
  const acc = new Map<string, AgentUsageRow>();
  for (const r of rows) {
    const key = `${r.surface}|${r.agent}`;
    const row = acc.get(key) ?? { surface: r.surface, agent: r.agent, pv: 0, notFoundPv: 0 };
    row.pv += Number(r.pv);
    if (r.statusClass === "not_found") row.notFoundPv += Number(r.pv);
    acc.set(key, row);
  }
  return [...acc.values()].sort((a, b) => b.pv - a.pv);
}

/** 未收录实体 Top(扩源 backlog):按 404 次数降序 */
export async function listTopMissingEntities(days = 7, limit = 10): Promise<MissingEntityRow[]> {
  const rows = await prisma.statsAgentDaily.findMany({
    where: { statDate: { gte: sinceDate(days) }, statusClass: "not_found" },
    select: { entityKind: true, entityKey: true, pv: true },
    orderBy: { pv: "desc" },
    take: Math.max(1, limit),
  });
  return rows.map((r) => ({
    entityKind: r.entityKind,
    entityKey: r.entityKey,
    pv: Number(r.pv),
  }));
}
