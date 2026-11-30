import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { FactCard } from "@/components/site/pricing/FactCard";
import { QuoteCards, type QuoteView } from "@/components/site/pricing/QuoteCards";
import {
  buildCitation,
  buildFactItems,
  buildQuoteFacts,
  quotePriceText,
} from "@/lib/pricing/facts";
import { buildModelJsonLd, type OfferView } from "@/lib/pricing/model-jsonld";
import { listModelPage } from "@/lib/pricing/model-page-read";
import { isPricingSlug, modelPagePath } from "@/lib/pricing/paths";
import { normalizeModelKey } from "@/lib/pricing/normalize";
import type { PublicModelRow } from "@/lib/pricing/public";
import { absoluteUrl } from "@/lib/seo/site";

/**
 * 牌价模型页(GEO 第 2 周批):一个模型一页,给 AI 引用与人类查价各一份落点。
 *
 * 为什么要独立页(不是 /pricing/ 的筛选态):筛选态是同一张表换个条件——那不是
 * 「这页独有的数据」。模型页独有的是:该模型的**完整档位表**、**各家报价**、
 * **降价史**、**能力矩阵**。防 doorway page 的判据只有一条:这页有没有只有它
 * 才有数据表。
 *
 * 事实卡与引用串的措辞只有一个出处(`@/lib/pricing/facts`),页面与未来的 API
 * 共用同一份,杜绝「页面说基准档、API 说起价」这种口径分叉。
 *
 * canonical 恒为无参路径:引用串带 `?c=ai` 回链标记,带参 URL 不得与无参 URL
 * 争同一个落地页(重复内容)。
 */
export const revalidate = 600;

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  if (!isPricingSlug(slug)) return {};
  const data = await listModelPage(slug);
  if (data === null) return {};
  const primary = data.primary;
  const description =
    primary === null
      ? `${data.displayName} 的 API 牌价、完整档位与降价史。`
      : `${data.displayName} 的 API 牌价:${buildQuoteFacts(primary).basisText}。数据截至 ${
          primary.dataAsOf
        }。`;
  return {
    title: `${data.displayName} API 牌价`,
    description,
    alternates: { canonical: modelPagePath(slug) },
    openGraph: {
      type: "website",
      title: `${data.displayName} API 牌价`,
      description,
      url: absoluteUrl(modelPagePath(slug)),
    },
  };
}

/** 一行报价 → 引用串 + 报价视图 */
function quoteView(
  row: PublicModelRow,
  path: string,
  displayName: string,
): { view: QuoteView; offer: OfferView } {
  const facts = buildQuoteFacts(row);
  const providerName = row.providerName ?? row.vendor;
  const citation = buildCitation({
    displayName,
    providerName,
    modality: row.modality,
    facts,
    path,
  });
  return {
    view: {
      providerName,
      vendor: row.vendor,
      official: row.providerKind === "official",
      priceText: quotePriceText(facts),
      basisText: facts.basisText,
      creditText: facts.creditText,
      dataAsOf: row.dataAsOf,
      sourceUrl: row.sourceUrl,
      tiers: row.tiers,
      citation,
    },
    offer: {
      providerName,
      currency: row.currency,
      price: facts.entryPrice,
      unitLabel: facts.unitLabel,
      sourceUrl: row.sourceUrl,
      tiers: row.tiers,
    },
  };
}

export default async function PricingModelPage({ params }: PageProps): Promise<React.ReactElement> {
  const { slug } = await params;
  if (!isPricingSlug(slug)) notFound();
  const data = await listModelPage(slug);
  if (data === null) notFound();

  const path = modelPagePath(slug);
  // 引用串写绝对地址:被 AI 抄走后要能直接当来源用(相对路径出了页面就断)
  const citeUrl = absoluteUrl(path);
  const primary = data.primary;
  const primaryFacts = primary === null ? null : buildQuoteFacts(primary);
  const primaryCitation =
    primary === null || primaryFacts === null
      ? ""
      : buildCitation({
          displayName: data.displayName,
          providerName: primary.providerName ?? primary.vendor,
          modality: data.modality,
          facts: primaryFacts,
          path: citeUrl,
        });
  const views = data.rows.map((row) => quoteView(row, citeUrl, data.displayName));
  const jsonLd = buildModelJsonLd({
    displayName: data.displayName,
    slug,
    modality: data.modality,
    url: absoluteUrl(path),
    facts: primaryFacts ?? buildQuoteFacts(data.rows[0]!),
    providerName: primary?.providerName ?? primary?.vendor ?? "",
    offers: views.map((v) => v.offer),
    tiers: primary?.tiers ?? [],
    citation: primaryCitation,
  });

  return (
    <article className="mx-auto w-full max-w-4xl">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <header>
        <h1 className="text-2xl font-bold text-text-1 sm:text-3xl">{data.displayName}</h1>
        <p className="mt-2 text-[12.5px] text-text-3">
          {primary !== null && <span>{primary.providerName ?? primary.vendor} · </span>}
          {data.modality !== null && <span>{data.modality} · </span>}
          {data.family !== null && <span>{data.family} · </span>}
          <span className="font-mono">{slug}</span>
        </p>
      </header>

      {primary !== null && primaryFacts !== null && (
        <div className="mt-6">
          <FactCard
            title={`${data.displayName} 牌价事实`}
            items={buildFactItems({ row: primary, facts: primaryFacts })}
            citation={primaryCitation}
            sourceUrl={primary.sourceUrl}
            sourceLabel="官方牌价页"
          />
        </div>
      )}

      <section className="mt-8">
        <h2 className="border-b border-line/60 pb-2 text-base font-semibold text-text-1">
          各家报价({data.rows.length})
        </h2>
        <div className="mt-4">
          <QuoteCards quotes={views.map((v) => v.view)} />
        </div>
      </section>

      {data.changes.length > 0 && (
        <section className="mt-8">
          <h2 className="border-b border-line/60 pb-2 text-base font-semibold text-text-1">
            降价史({data.changes.length})
          </h2>
          <ul className="mt-3 space-y-2">
            {data.changes.map((c) => (
              <li key={c.id} className="flex flex-wrap items-baseline gap-x-3 text-[12.5px]">
                <span className="text-text-2">{c.providerName}</span>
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

      {data.siblings.length > 0 && (
        <section className="mt-8">
          <h2 className="border-b border-line/60 pb-2 text-base font-semibold text-text-1">
            同厂商其它型号
          </h2>
          <ul className="mt-3 space-y-1.5">
            {data.siblings.map((s) => (
              <li key={s.modelKey}>
                <Link
                  href={modelPagePath(s.modelDictKey ?? normalizeModelKey(s.modelKey))}
                  className="text-[13px] text-text-1 hover:text-accent-hover"
                >
                  {s.modelDisplayName ?? s.modelKey}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.relatedPosts.length > 0 && (
        <section className="mt-8">
          <h2 className="border-b border-line/60 pb-2 text-base font-semibold text-text-1">
            相关原创文章
          </h2>
          <ul className="mt-3 space-y-1.5">
            {data.relatedPosts.map((p) => (
              <li key={p.id}>
                <Link href={p.path} className="text-[13px] text-text-1 hover:text-accent-hover">
                  {p.title}
                </Link>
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
