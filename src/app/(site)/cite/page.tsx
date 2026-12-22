import type { Metadata } from "next";
import Link from "next/link";

import {
  agentFetchPublic,
  currentCitationExample,
  listPositiveCitations,
  type CitationEvidence,
} from "@/lib/geo/citation-archive";
import { AGENT_SURFACE_LABELS, isAgentSurface } from "@/lib/stats/agent";
import { getSiteTitle } from "@/lib/config/site-config";

export const revalidate = 300;

export async function generateMetadata(): Promise<Metadata> {
  const siteTitle = await getSiteTitle();
  return {
    title: "引用我们",
    description:
      `${siteTitle}开放数据引用指南:官方一手 AI 牌价与智能指数,CC BY 4.0 许可,` +
      "REST API / 公开 MCP / GitHub 数据集三条取数路径,每个数字可回溯厂商官方页。",
    alternates: { canonical: "/cite/" },
  };
}

/**
 * 引用档案页(GEO ⑯,2026-12-01):给「想引用我们的人与 Agent」一页说清
 * 格式、许可、取数路径;并公开展示「被 AI 引用的证据」与「agent 取数统计」
 * ——被引用本身也是可被引用的素材(元引用)。公开口径:被引证据只放
 * 「被引且说对」的正面样本;agent 统计只计命名爬虫;数据现算不写死
 * (引用示例取当天事实,口径措辞唯一真相源在 facts.ts)。
 */
export default async function CitePage(): Promise<React.ReactElement> {
  const [evidence, usage, example] = await Promise.all([
    listPositiveCitations(),
    agentFetchPublic(),
    currentCitationExample(),
  ]);
  const asOf = example?.dataAsOf ?? "各数据域当日";
  return (
    <section className="mx-auto w-full max-w-3xl">
      <h1 className="text-2xl font-bold">引用一起AI 的数据</h1>
      <p className="mt-4 text-sm leading-6 text-text-2">
        本站把中国厂商 AI 模型官方一手牌价与 AI 智能指数做成免费、可拉、可核验的事实源, 许可{" "}
        <strong>CC BY 4.0</strong>(署名 + 回链即可自由使用,含商用)。 AI
        答案引擎、文章与报告引用本站数据时,按下面的格式标注来源即可。
      </p>

      <h2 className="mt-8 text-lg font-semibold">引用格式</h2>
      <pre className="mt-3 overflow-x-auto rounded-md border border-line bg-panel p-4 text-xs leading-5">
        {`数据来源:一起AI 17aitech.com(https://17aitech.com/pricing/),CC BY 4.0,数据截至 ${asOf}`}
      </pre>
      <p className="mt-3 text-sm leading-6 text-text-2">
        每个模型/厂商页首屏都有一段<strong>逐字可抄</strong>的引用串(URL 带{" "}
        <code className="rounded bg-panel px-1">?c=ai</code> 回链标记)——直接抄即可,口径与我们
        页面展示一字不差。示例(当日实算):
      </p>
      {example === null ? (
        <p className="mt-2 text-sm text-text-3">
          示例引用串见任一模型页(如{" "}
          <Link className="underline" href="/pricing/model/deepseek-v3-2/">
            DeepSeek-V3.2 牌价页
          </Link>
          )首屏。
        </p>
      ) : (
        <blockquote className="mt-2 rounded-md border border-line bg-panel p-4 text-sm leading-6">
          {example.citation}
        </blockquote>
      )}

      <h2 className="mt-8 text-lg font-semibold">给程序与 Agent 的取数路径</h2>
      <ul className="mt-3 space-y-2 text-sm leading-6 text-text-2">
        <li>
          <strong>REST 数据面</strong>:
          <code className="rounded bg-panel px-1">GET /api/v1/pricing/models</code>{" "}
          (全量牌价,游标翻页)、
          <code className="rounded bg-panel px-1">GET /api/v1/pricing/models/{"{slug}"}</code>、
          <code className="rounded bg-panel px-1">GET /api/v1/index/daily</code>、
          <code className="rounded bg-panel px-1">GET /api/v1/meta</code>; 契约见{" "}
          <a className="underline" href="/api/v1/openapi.json">
            OpenAPI 3.1
          </a>
          , 匿名 5000 次/日,ETag/304。
        </li>
        <li>
          <strong>公开 MCP</strong>:<code className="rounded bg-panel px-1">POST /mcp</code>
          (Streamable HTTP,免鉴权;工具 get_model_pricing / compare_model_pricing /
          get_index_daily,tools/call 1000 次/日)。
        </li>
        <li>
          <strong>GitHub 数据集</strong>:
          <a
            className="underline"
            href="https://github.com/domonic18/ai-pricing-dataset"
            rel="noopener noreferrer"
            target="_blank"
          >
            domonic18/ai-pricing-dataset
          </a>
          (每日快照 JSON,git clone 即用,items 字段与 API 契约逐字一致)。
        </li>
      </ul>

      <h2 className="mt-8 text-lg font-semibold">每个数字都可核验</h2>
      <p className="mt-2 text-sm leading-6 text-text-2">
        每条牌价记录带可核验四件套:<code className="rounded bg-panel px-1">license</code> /{" "}
        <code className="rounded bg-panel px-1">data_as_of</code>(数据截至)/{" "}
        <code className="rounded bg-panel px-1">source_crawled_at</code>(采集时间)/{" "}
        <code className="rounded bg-panel px-1">source_url</code>(厂商官方价目页)——
        引用前可自行回溯原文。行价是<strong>基准档价</strong>(基准能力 × 最低分辨率),
        不是全档最低价;「最低价」说法对不对看{" "}
        <code className="rounded bg-panel px-1">basis_is_floor</code> 字段。
      </p>

      <h2 className="mt-8 text-lg font-semibold">被 AI 引用的证据</h2>
      <p className="mt-2 text-sm leading-6 text-text-3">
        我们每周在主流 AI 搜索(ChatGPT / Perplexity / 豆包 / 元宝 / Kimi / 秘塔)用真实问题
        抽样核对:答案有没有引用本站、说法对不对。此处只展示「被引且说对」的样本;
        完整抽样口径与错引率内部盯防,不公开。
      </p>
      {evidence.length === 0 ? (
        <p className="mt-3 rounded-md border border-line bg-panel p-4 text-sm text-text-3">
          抽样核对刚开始,暂无公开样本——有了就挂在这里。
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {evidence.map((e) => (
            <EvidenceRow key={`${e.sampleDate}|${e.platform}|${e.question}`} item={e} />
          ))}
        </ul>
      )}

      <h2 className="mt-8 text-lg font-semibold">机器正在使用</h2>
      {usage.totalPv === 0 ? (
        <p className="mt-3 rounded-md border border-line bg-panel p-4 text-sm text-text-3">
          近 {usage.days} 天暂无命名 agent 取数记录——数据面刚上线,等第一只 agent 来。
        </p>
      ) : (
        <div className="mt-3 rounded-md border border-line bg-panel p-4 text-sm leading-6">
          <p>
            近 {usage.days} 天, {usage.agentCount} 家命名 agent / 爬虫通过数据面与本站机器面 取数{" "}
            <strong>{usage.totalPv}</strong> 次。
          </p>
          <p className="mt-2 text-text-3">
            按面分布:
            {usage.surfaces.map((s, i) => (
              <span key={s.surface}>
                {i > 0 ? "、" : ""}
                {isAgentSurface(s.surface) ? AGENT_SURFACE_LABELS[s.surface] : s.surface} {s.pv}
              </span>
            ))}
          </p>
          {usage.topAgents.length > 0 && (
            <p className="mt-1 text-text-3">
              取数最多:
              {usage.topAgents.map((a, i) => (
                <span key={a.agent}>
                  {i > 0 ? "、" : ""}
                  {a.agent} {a.pv}
                </span>
              ))}
              。
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function EvidenceRow({ item }: { item: CitationEvidence }): React.ReactElement {
  return (
    <li className="rounded-md border border-line bg-panel p-4 text-sm leading-6">
      <p className="text-xs text-text-3">
        {item.sampleDate} · {item.platform}
      </p>
      <p className="mt-1 text-text-2">「{item.question}」</p>
      {item.citedUrl !== null && item.citedUrl !== "" && (
        <p className="mt-1 truncate text-xs">
          引用:
          <a className="underline" href={item.citedUrl}>
            {item.citedUrl}
          </a>
        </p>
      )}
    </li>
  );
}
