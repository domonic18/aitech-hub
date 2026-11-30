/**
 * AI 智能指数的数值表(纯服务端组件,RSC)。
 *
 * 为什么图表旁边必须有表:图表是画给眼睛的,AI 与爬虫读不到。数值可提取
 * (GEO 的硬要求)靠的是 SSR 明文表格——这一页因此同时是「人看的看板」与
 * 「机器可抄的数表」。
 */
import type { EciModelRow } from "@/lib/ai-index/capability";
import type { IndexDailyRow } from "@/lib/ai-index/jsonld";

/** 每日指数数值表(最近 N 天,倒序) */
export function AiIndexDailyTable({ rows }: { rows: IndexDailyRow[] }): React.ReactElement | null {
  if (rows.length === 0) return null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[12.5px]">
        <caption className="sr-only">
          AI 智能指数每日数值(能力基线、冲击分、智能指数、事件数)
        </caption>
        <thead>
          <tr className="text-text-3">
            <th className="py-1 pr-3 font-normal">日期</th>
            <th className="py-1 pr-3 font-normal">能力基线</th>
            <th className="py-1 pr-3 font-normal">冲击分</th>
            <th className="py-1 pr-3 font-normal">智能指数</th>
            <th className="py-1 font-normal">事件数</th>
          </tr>
        </thead>
        <tbody>
          {[...rows].reverse().map((r) => (
            <tr key={r.date} className="border-t border-line/50">
              <td className="py-1 pr-3 font-mono text-text-1">{r.date}</td>
              <td className="py-1 pr-3 font-mono text-text-1">
                {r.capability === null ? "—" : r.capability.toFixed(2)}
              </td>
              <td className="py-1 pr-3 font-mono text-text-1">{r.velocity.toFixed(2)}</td>
              <td className="py-1 pr-3 font-mono text-text-1">{r.intelligenceIndex.toFixed(2)}</td>
              <td className="py-1 font-mono text-text-1">{r.eventCount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 能力水位排行表(ECI 前 N;含 90% 可信区间) */
export function AiIndexEciTable({ rows }: { rows: EciModelRow[] }): React.ReactElement | null {
  if (rows.length === 0) return null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[12.5px]">
        <caption className="sr-only">模型能力指数(Epoch ECI)排行榜</caption>
        <thead>
          <tr className="text-text-3">
            <th className="py-1 pr-3 font-normal">模型</th>
            <th className="py-1 pr-3 font-normal">机构</th>
            <th className="py-1 pr-3 font-normal">ECI</th>
            <th className="py-1 pr-3 font-normal">90% 区间</th>
            <th className="py-1 font-normal">发布日</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.displayName}-${r.date}`} className="border-t border-line/50">
              <td className="py-1 pr-3 text-text-1">{r.displayName}</td>
              <td className="py-1 pr-3 text-text-3">{r.organization}</td>
              <td className="py-1 pr-3 font-mono text-text-1">{r.eci.toFixed(1)}</td>
              <td className="py-1 pr-3 font-mono text-text-3">
                {r.ciLow.toFixed(1)} – {r.ciHigh.toFixed(1)}
              </td>
              <td className="py-1 font-mono text-text-3">{r.date}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
