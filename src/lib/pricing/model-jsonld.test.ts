/**
 * 模型页 / 厂商页结构化数据的单测锚。
 *
 * 这里的产出是「给 AI 抄的事实」,不是装饰:Offer 的 seller 必须是厂商本人
 * (不是本站冒充卖方),档位价必须逐档可取,引用串必须逐字在场。
 */
import { describe, expect, it } from "vitest";

import { buildModelJsonLd, buildProviderJsonLd, type OfferView } from "./model-jsonld";
import type { PublicTierRow } from "./public";

const tiers: PublicTierRow[] = [
  {
    tierLabel: "无输入视频·720p",
    inputPrice: null,
    outputPrice: 1,
    cachePrice: null,
    minTokens: null,
    maxTokens: null,
    params: null,
    unit: "per_second",
    currency: "CNY",
  },
  {
    tierLabel: "无输入视频·1080p",
    inputPrice: null,
    outputPrice: 1.5,
    cachePrice: null,
    minTokens: null,
    maxTokens: null,
    params: null,
    unit: "per_second",
    currency: "CNY",
  },
];

const offers: OfferView[] = [
  {
    providerName: "快手可灵",
    currency: "CNY",
    price: 1,
    unitLabel: "元/秒",
    sourceUrl: "https://klingai.com/dev/pricing",
    tiers,
  },
];

const facts = {
  entryPrice: 1,
  currency: "CNY",
  priceUnit: "per_second",
  unitLabel: "元/秒",
  inputPrice: null,
  outputPrice: 1,
  basis: { capability: "无输入视频", resolution: "720p" },
  basisText: "基准:无输入视频 × 720p(非全档最低价)",
  creditText: "官方口径 1 积分 = 1 元",
  dataAsOf: "2026-11-30",
  tokenPriced: false,
};

describe("buildModelJsonLd", () => {
  it("Product + 各家 Offer:seller 是厂商本人,档位逐条可取", () => {
    const ld = buildModelJsonLd({
      displayName: "Kling 4.0",
      slug: "kling-4-0",
      modality: "video",
      url: "https://example.com/pricing/model/kling-4-0/",
      facts,
      providerName: "快手可灵",
      offers,
      tiers,
      citation: "Kling 4.0(快手可灵)视频生成 ¥1/秒(来源 https://example.com/?c=ai)",
    });
    expect(ld["@type"]).toBe("Product");
    expect(ld.brand).toEqual({ "@type": "Brand", name: "快手可灵" });

    const offer = (ld.offers as Array<Record<string, unknown>>)[0]!;
    expect(offer["@type"]).toBe("Offer");
    expect(offer.seller).toEqual({ "@type": "Organization", name: "快手可灵" });
    expect(offer.price).toBe(1);
    expect(offer.priceCurrency).toBe("CNY");

    const props = JSON.stringify(ld.additionalProperty);
    expect(props).toContain("档位:无输入视频·720p");
    expect(props).toContain("¥1/秒");
    expect(props).toContain("¥1.5/秒");
    expect(props).toContain("基准:无输入视频 × 720p(非全档最低价)");
    expect(props).toContain("1 积分 = 1 元");
    expect(props).toContain("?c=ai");
  });

  it("未公布的价不出现在 Offer 里(不臆测)", () => {
    const ld = buildModelJsonLd({
      displayName: "M",
      slug: "m",
      modality: null,
      url: "https://example.com/pricing/model/m/",
      facts: { ...facts, entryPrice: null, outputPrice: null },
      providerName: "P",
      offers: [{ ...offers[0]!, price: null }],
      citation: "x",
    });
    const offer = (ld.offers as Array<Record<string, unknown>>)[0]!;
    expect(offer.price).toBeUndefined();
    expect(offer.priceCurrency).toBeUndefined();
    expect(offer.priceSpecification).toEqual({
      "@type": "UnitPriceSpecification",
      unitText: "元/秒",
    });
  });
});

describe("buildProviderJsonLd", () => {
  it("Organization + sameAs 官方牌价页 + 收录计数", () => {
    const ld = buildProviderJsonLd({
      name: "快手可灵",
      slug: "kuaishou-kling",
      url: "https://example.com/pricing/provider/kuaishou-kling/",
      sourceKind: "official",
      region: "cn",
      homepageUrl: "https://klingai.com/dev/pricing",
      modelCount: 3,
      quoteCount: 5,
      citation: "快手可灵(厂商一手定价)在 17aitech.com 收录 3 个型号、5 条牌价",
    });
    expect(ld["@type"]).toBe("Organization");
    expect(ld.sameAs).toBe("https://klingai.com/dev/pricing");
    const props = JSON.stringify(ld.additionalProperty);
    expect(props).toContain("厂商一手定价");
    expect(props).toContain("3");
    expect(props).toContain("5");
  });
});
