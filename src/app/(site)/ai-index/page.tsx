import type { Metadata } from "next";

import { AiIndexCharts } from "@/components/site/ai-index/AiIndexCharts";
import { AiIndexDailyTable, AiIndexEciTable } from "@/components/site/ai-index/AiIndexTables";
import { getEciFrontier, listTopEciModels } from "@/lib/ai-index/capability";
import { buildAiIndexJsonLd } from "@/lib/ai-index/jsonld";
import { getEciSyncStatus, listAiIndexDaily } from "@/lib/ai-index/read";
import { parseTopEvents } from "@/lib/ai-index/top-events";
import { getSiteTitle } from "@/lib/config/site-config";
import { absoluteUrl } from "@/lib/seo/site";

const PAGE_PATH = "/ai-index/";

export const metadata: Metadata = {
  title: "AI 智能指数",
  description: "追踪 AI 发展速度：能力水位、冲击脉冲与智能指数趋势。",
  alternates: { canonical: PAGE_PATH },
};

export const revalidate = 300;

export default async function AiIndexPage(): Promise<React.ReactElement> {
  // 1. 能力层:Epoch ECI 前沿轨迹(来自 ai_index_eci_model 表,worker 日采)
  const frontier = await getEciFrontier();
  const eciFrontierData = frontier.map((r, i) => ({
    x: new Date(r.date).getTime(),
    y: r.eci,
    // 只标当前前沿模型的名称,避免 23 个点全标注
    label: i === frontier.length - 1 ? r.model : undefined,
  }));

  // 2. 脉冲层与合成指数:由 ai_index_daily 表驱动
  const dailyRows = await listAiIndexDaily(180);
  const intelligenceData = dailyRows.map((r) => ({
    x: new Date(r.date).getTime(),
    y: r.intelligenceIndex,
  }));
  const impactData = dailyRows.map((r) => ({
    x: new Date(r.date).getTime(),
    y: r.eventCount > 0 ? r.velocity : null,
  }));

  // 3. 数值面(GEO 第 2 周批):图表给眼睛,表给机器——ECI 排行 + 每日指数
  const topModels = await listTopEciModels(20);

  const sync = await getEciSyncStatus();
  const latest = dailyRows[dailyRows.length - 1];
  const latestEvents = latest ? parseTopEvents(latest.topEvents) : [];

  const jsonLd = buildAiIndexJsonLd({
    url: absoluteUrl(PAGE_PATH),
    daily: dailyRows,
    topModels,
    siteName: await getSiteTitle(),
  });

  return (
    <section className="mx-auto w-full max-w-5xl px-4 py-8">
      {jsonLd !== null && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      )}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-text-1">AI 智能指数</h1>
        <p className="mt-3 max-w-3xl text-text-2">
          两条线合成一个数：Epoch 的客观能力刻度(ECI)给出 AI 能力的真实水位， 电报流里当天真正与 AI
          相关的事件给出冲击脉冲。能力抬升是长线，事件冲击是台阶。
        </p>
        <p className="mt-2 text-xs text-text-3">
          {sync.modelCount > 0
            ? `ECI 数据截至 ${sync.latestModelDate ?? "未知"}（${sync.modelCount} 个模型）${
                sync.lastOkAt !== null
                  ? ` · 最近同步 ${sync.lastOkAt.toISOString().slice(0, 10)}`
                  : ""
              }`
            : "ECI 能力层尚无数据,等待首次日采同步。"}
        </p>
        {sync.stale && (
          <p className="mt-1 text-xs text-amber">
            能力水位同步已滞后 {sync.staleDays ?? "—"} 天,指数里的能力基线可能不是最新刻度。
          </p>
        )}
      </div>

      <AiIndexCharts
        intelligenceData={intelligenceData}
        eciFrontier={eciFrontierData}
        impactData={impactData}
        latestEvents={latestEvents}
        capabilityBaseline={latest?.capability ?? null}
      />

      {topModels.length > 0 && (
        <section className="mt-10">
          <h2 className="border-b border-line/60 pb-2 text-base font-semibold text-text-1">
            能力水位排行(Epoch ECI)
          </h2>
          <p className="mt-2 text-[12.5px] text-text-3">
            ECI 是 Epoch 用 IRT 把各家 benchmark 折算到同一把能力尺上的分数,数值越高综合能力越强。
          </p>
          <div className="mt-3">
            <AiIndexEciTable rows={topModels} />
          </div>
        </section>
      )}

      {dailyRows.length > 0 && (
        <section className="mt-10">
          <h2 className="border-b border-line/60 pb-2 text-base font-semibold text-text-1">
            每日指数数值(最近 30 天)
          </h2>
          <div className="mt-3">
            <AiIndexDailyTable rows={dailyRows.slice(-30)} />
          </div>
        </section>
      )}
    </section>
  );
}
