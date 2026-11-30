import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { FactCard } from "@/components/site/pricing/FactCard";
import { buildQuoteFacts, quotePriceText } from "@/lib/pricing/facts";
import { buildProviderJsonLd } from "@/lib/pricing/model-jsonld";
import { listProviderPage } from "@/lib/pricing/model-page-read";
import { isPricingSlug, modelPagePath, providerPagePath } from "@/lib/pricing/paths";
import { normalizeModelKey } from "@/lib/pricing/normalize";
import { withCiteParam } from "@/lib/seo/citation";
import { absoluteUrl } from "@/lib/seo/site";

/**
 * 牌价厂商页(GEO 第 2 周批):一个厂商一页,聚合它全部型号、套餐与降价史。
 *
 * 与模型页的分工:模型页讲「一个模型多少钱」(可比价的事实),厂商页讲「这家
 * 收哪些型号、是不是一手价、降价史」——两家页面各自有对方没有的数据表,
 * 不重复(防 doorway page 的判据只有这一条)。
 *
 * canonical 恒为无参路径(引用串带 ?c=ai 回链标记,带参 URL 不与无参争同一页)。
 */
export const revalidate = 600;

interface PageProps {
  params: Promise<{ slug: string }>;
}

/** 厂商级引用串(逐字可抄) */
function providerCitation(input: {
  name: string;
  kindLabel: string;
  modelCount: number;
  quoteCount: number;
  path: string;
}): string {
  return `${input.name}(${input.kindLabel})在 17aitech.com 收录 ${input.modelCount} 个型号、${input.quoteCount} 条牌价(来源 ${input.path})`;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  if (!isPricingSlug(slug)) return {};
  const data = await listProviderPage(slug);
  if (data === null) return {};
  const kindLabel = data.sourceKind === "official" ? "厂商一手定价" : "聚合平台挂牌价";
  const description = `${data.name}(${kindLabel})在 17aitech.com 的 API 牌价收录:${data.modelCount} 个型号、${data.rows.length} 条报价,含完整档位与降价史。`;
  return {
    title: `${data.name} API 牌价`,
    description,
    alternates: { canonical: providerPagePath(slug) },
    openGraph: {
      type: "website",
      title: `${data.name} API 牌价`,
      description,
      url: absoluteUrl(providerPagePath(slug)),
    },
  };
}

export default async function PricingProviderPage({
  params,
}: PageProps): Promise<React.ReactElement> {
  const { slug } = await params;
  if (!isPricingSlug(slug)) notFound();
  const data = await listProviderPage(slug);
  if (data === null) notFound();

  const kindLabel = data.sourceKind === "official" ? "厂商一手定价" : "聚合平台挂牌价";
  const path = providerPagePath(slug);
  const citation = providerCitation({
    name: data.name,
    kindLabel,
    modelCount: data.modelCount,
    quoteCount: data.rows.length,
    path: withCiteParam(absoluteUrl(path)),
  });
  const jsonLd = buildProviderJsonLd({
    name: data.name,
    slug,
    url: absoluteUrl(path),
    sourceKind: data.sourceKind,
    region: data.region,
    homepageUrl: data.homepageUrl,
    modelCount: data.modelCount,
    quoteCount: data.rows.length,
    citation,
  });

  return (
    <article className="mx-auto w-full max-w-4xl">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <header>
        <h1 className="text-2xl font-bold text-text-1 sm:text-3xl">{data.name}</h1>
        <p className="mt-2 text-[12.5px] text-text-3">
          {kindLabel} · 收录 {data.modelCount} 个型号 / {data.rows.length} 条报价
          {data.homepageUrl !== null && (
            <>
              {" · "}
              <a
                href={data.homepageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue hover:text-blue/80"
              >
                官方定价页
              </a>
            </>
          )}
        </p>
      </header>

      <div className="mt-6">
        <FactCard
          title={`${data.name} 收录事实`}
          items={[
            { label: "来源类型", value: kindLabel },
            { label: "收录型号", value: `${data.modelCount} 个` },
            { label: "报价条数", value: `${data.rows.length} 条` },
            { label: "数据截至", value: data.rows[0]?.dataAsOf ?? "未知" },
          ]}
          citation={citation}
          sourceUrl={data.homepageUrl}
          sourceLabel="官方定价页"
        />
      </div>

      <section className="mt-8">
        <h2 className="border-b border-line/60 pb-2 text-base font-semibold text-text-1">
          全部型号与报价({data.rows.length})
        </h2>
        <div className="mt-4 space-y-2">
          {data.rows.map((row) => {
            const facts = buildQuoteFacts(row);
            const slugOfRow = row.modelDictKey ?? normalizeModelKey(row.modelKey);
            return (
              <article
                key={`${row.vendor}|${row.modelKey}`}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line/40 py-2 last:border-b-0"
              >
                <Link
                  href={modelPagePath(slugOfRow)}
                  className="text-[13.5px] font-medium text-text-1 hover:text-accent-hover"
                >
                  {row.modelDisplayName ?? row.modelKey}
                </Link>
                <span className="font-mono text-[13px] text-text-1">{quotePriceText(facts)}</span>
                <span className="text-[11.5px] text-text-3">{facts.basisText}</span>
                <span className="ml-auto font-mono text-[11.5px] text-text-3">{row.dataAsOf}</span>
              </article>
            );
          })}
        </div>
      </section>

      {data.plans.length > 0 && (
        <section className="mt-8">
          <h2 className="border-b border-line/60 pb-2 text-base font-semibold text-text-1">
            订阅套餐({data.plans.length})
          </h2>
          <ul className="mt-3 space-y-2">
            {data.plans.map((p) => (
              <li key={`${p.vendor}|${p.planName}`} className="text-[13px] text-text-1">
                <span className="font-medium">{p.planName}</span>
                <span className="text-text-3"> · {p.quotaDesc}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.changes.length > 0 && (
        <section className="mt-8">
          <h2 className="border-b border-line/60 pb-2 text-base font-semibold text-text-1">
            降价史({data.changes.length})
          </h2>
          <ul className="mt-3 space-y-2">
            {data.changes.map((c) => (
              <li key={c.id} className="flex flex-wrap items-baseline gap-x-3 text-[12.5px]">
                <span className="font-mono text-text-1">{c.modelKey}</span>
                <span className="font-mono text-text-3 line-through">
                  {c.oldOutputPrice !== null ? c.oldOutputPrice : c.oldInputPrice}
                </span>
                <span className="text-text-3">→</span>
                <span className="font-mono text-text-1">
                  {c.newOutputPrice !== null ? c.newOutputPrice : c.newInputPrice}
                </span>
                {c.dropPct !== null && (
                  <span className="font-mono text-green-hi">-{c.dropPct.toFixed(1)}%</span>
                )}
                <span className="ml-auto font-mono text-text-3">{c.changedAt}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="mt-10 border-t border-line/60 pt-4 text-[13px] text-text-3">
        <Link href="/pricing/" className="hover:text-text-1">
          ← 返回牌价速查
        </Link>
      </footer>
    </article>
  );
}
