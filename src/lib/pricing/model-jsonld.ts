/**
 * 模型页 / 厂商页的结构化数据(GEO 第 2 周批)。纯函数、零库依赖零 env。
 *
 * 与 `/pricing/` 的 JSON-LD(中立目录 ItemList)口径不同,这里**用 Offer**:
 * 那一页的条目是「我们的牌价表行」,冒充卖方有作弊信号;而模型页的 Product 是
 * **厂商的模型**,Offer 的 seller 就是该厂商、price 是厂商的牌价——这是事实
 * 关系,不是冒充卖 ourselves。所以 Offer 用在这里是恰当的。
 *
 * 档位价也进结构化数据(每个档位一条 PropertyValue),让 agent 不用解析表格
 * 就能拿到分分辨率/分上下文的价格。
 */
import { priceText, priceValue, type QuoteFacts } from "./facts";
import { modalityLabel } from "./jsonld";
import type { PublicTierRow } from "./public";

/** 一条厂商报价(结构化数据用) */
export interface OfferView {
  providerName: string;
  currency: string;
  /** 行价;null = 未公布 */
  price: number | null;
  /** 计价单位中文标签 */
  unitLabel: string;
  /** 出处(官方牌价页) */
  sourceUrl: string;
  /** 该家的完整档位 */
  tiers: PublicTierRow[];
}

/** 档位 → 结构化属性(每档一条:档位名 → 价) */
function tierProperties(tiers: readonly PublicTierRow[]): Record<string, unknown>[] {
  return tiers.map((t) => ({
    "@type": "PropertyValue",
    name: `档位:${t.tierLabel}`,
    value:
      priceText(t.outputPrice ?? t.inputPrice, t.currency, t.unit) ??
      priceText(t.inputPrice, t.currency, t.unit) ??
      "未公布",
  }));
}

/** 模型页 JSON-LD(Product + 各家 Offer) */
export function buildModelJsonLd(input: {
  displayName: string;
  slug: string;
  modality: string | null;
  /** 页面绝对地址 */
  url: string;
  /** 主报价的事实集(口径与引用串) */
  facts: QuoteFacts;
  /** 主报价的厂商名 */
  providerName: string;
  /** 各家报价 */
  offers: OfferView[];
  /** 主报价行所属厂商的档位(逐档进结构化数据);缺省取第一家 */
  tiers?: readonly PublicTierRow[];
  /** 逐字可抄的引用串 */
  citation: string;
}): Record<string, unknown> {
  const { facts } = input;
  const props: Record<string, unknown>[] = [
    { "@type": "PropertyValue", name: "计价口径", value: facts.basisText },
    { "@type": "PropertyValue", name: "计价单位", value: facts.unitLabel },
  ];
  if (facts.creditText !== null) {
    props.push({ "@type": "PropertyValue", name: "积分口径", value: facts.creditText });
  }
  props.push({ "@type": "PropertyValue", name: "数据截至", value: facts.dataAsOf });
  props.push({ "@type": "PropertyValue", name: "引用串", value: input.citation });
  props.push(...tierProperties(input.tiers ?? input.offers[0]?.tiers ?? []));

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: input.displayName,
    alternateName: input.slug,
    description: `${input.displayName} 的 API 牌价:${
      priceText(facts.entryPrice, facts.currency, facts.priceUnit) ?? "未公布"
    }。${facts.basisText}。`,
    url: input.url,
    brand: { "@type": "Brand", name: input.providerName },
    category: `AI 模型 · ${modalityLabel(input.modality)}`,
    additionalProperty: props,
    offers: input.offers.map((o) => ({
      "@type": "Offer",
      seller: { "@type": "Organization", name: o.providerName },
      ...(o.price === null ? {} : { price: priceValue(o.price), priceCurrency: o.currency }),
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        ...(o.price === null ? {} : { price: priceValue(o.price), priceCurrency: o.currency }),
        unitText: o.unitLabel,
      },
      url: o.sourceUrl,
      description: `数据截至 ${facts.dataAsOf}`,
    })),
  };
}

/** 厂商页 JSON-LD(Organization:厂商 + 其型号数与来源类型) */
export function buildProviderJsonLd(input: {
  name: string;
  slug: string;
  url: string;
  sourceKind: string;
  region: string;
  homepageUrl: string | null;
  modelCount: number;
  quoteCount: number;
  /** 厂商级引用串 */
  citation: string;
}): Record<string, unknown> {
  const kindLabel = input.sourceKind === "official" ? "厂商一手定价" : "聚合平台挂牌价";
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: input.name,
    alternateName: input.slug,
    url: input.url,
    ...(input.homepageUrl === null ? {} : { sameAs: input.homepageUrl }),
    description: `${input.name}(${kindLabel})在 17aitech.com 的 API 牌价收录:${input.modelCount} 个型号、${input.quoteCount} 条报价。`,
    additionalProperty: [
      { "@type": "PropertyValue", name: "来源类型", value: kindLabel },
      { "@type": "PropertyValue", name: "收录型号数", value: `${input.modelCount}` },
      { "@type": "PropertyValue", name: "报价条数", value: `${input.quoteCount}` },
      { "@type": "PropertyValue", name: "引用串", value: input.citation },
    ],
  };
}
