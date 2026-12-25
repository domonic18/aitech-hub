/**
 * /api/v1 序列化契约单测(GEO 第 4 周批):字段口径的回归锚。
 * 重点:price_basis 与事实卡同源措辞 / basis_is_floor 双向 / citation 带 ?c=ai
 * 且 URL 绝对化 / 单位中文标签 / 积分折算。纯函数,零 mock。
 */
import { describe, expect, it } from "vitest";

import type { PublicModelRow, PublicTierRow } from "@/lib/pricing/public";

import { serializePricingItem, V1_LICENSE } from "./serialize";

function tier(overrides: Partial<PublicTierRow> = {}): PublicTierRow {
  return {
    tierLabel: "标准·720p",
    inputPrice: null,
    outputPrice: 1,
    cachePrice: null,
    minTokens: null,
    maxTokens: null,
    unit: "per_second",
    currency: "CNY",
    params: null,
    ...overrides,
  };
}

function row(overrides: Partial<PublicModelRow> = {}): PublicModelRow {
  return {
    id: "1",
    vendor: "快手·可灵",
    modelKey: "kling-4-0",
    currency: "CNY",
    inputPrice: null,
    outputPrice: 1,
    freeTier: null,
    isFree: false,
    contextWindow: null,
    note: null,
    dataAsOf: "2026-11-27",
    sourceUrl: "https://klingai.com/dev/pricing",
    sourceCrawledAt: "2026-11-30T08:00:00.000Z",
    region: "cn",
    providerKey: "kuaishou-kling",
    providerName: "快手可灵",
    providerKind: "official",
    modelDictKey: "kling-4-0",
    modelGroupKey: null,
    modelDisplayName: "可灵 Kling 4.0",
    modelFamily: "kling",
    modality: "video",
    priceUnit: "per_second",
    protocols: [],
    tiers: [],
    ...overrides,
  };
}

/** 可灵视频行(积分折算 + 具体基准档):与生产 note 格式一字不差 */
function klingVideoRow(overrides: Partial<PublicModelRow> = {}): PublicModelRow {
  return row({
    note: "[官方页爬虫 2026-11-27] Kling 4.0 · 无输入视频·720p(1 积分/秒,1 积分 = 1 元)",
    tiers: [
      tier({ tierLabel: "无输入视频·720p", outputPrice: 1 }),
      tier({ tierLabel: "无输入视频·1080p", outputPrice: 3.5 }),
    ],
    ...overrides,
  });
}

describe("serializePricingItem", () => {
  it("视频积分行:基准价 / 口径句 / 积分折算 / basis_is_floor", () => {
    const item = serializePricingItem(klingVideoRow(), "可灵 Kling 4.0", "https://example.com");
    expect(item.entry_price).toBe(1);
    expect(item.is_entry_price).toBe(true);
    expect(item.price_basis).toBe("基准:无输入视频 × 720p(非全档最低价)");
    expect(item.credit_rate).toEqual({ cny_per_credit: 1 });
    expect(item.credit_text).toBe("官方口径 1 积分 = 1 元");
    expect(item.basis_is_floor).toBe(true);
    expect(item.unit_label).toBe("元/秒");
    expect(item.license).toBe(V1_LICENSE);
    expect(item.license).toBe("CC BY 4.0");
  });

  it("citation:展示名/厂商/模态/价/口径/截至/绝对地址 + ?c=ai 回链", () => {
    const item = serializePricingItem(klingVideoRow(), "可灵 Kling 4.0", "https://example.com");
    expect(item.citation).toContain("可灵 Kling 4.0(快手可灵)视频生成");
    expect(item.citation).toContain("¥1/秒");
    expect(item.citation).toContain("基准:无输入视频 × 720p");
    expect(item.citation).toContain("数据截至 2026-11-27");
    expect(item.citation).toContain("https://example.com/pricing/model/kling-4-0/?c=ai");
    expect(item.page_url).toBe("https://example.com/pricing/model/kling-4-0/");
  });

  it("basis_is_floor=false:存在低于基准档的档位时如实给 false", () => {
    const r = klingVideoRow({
      outputPrice: 3.5,
      note: "[官方页爬虫 2026-11-27] Kling 4.0 · 无输入视频·1080p(1 积分/秒,1 积分 = 1 元)",
      tiers: [
        tier({ tierLabel: "无输入视频·720p", outputPrice: 1 }),
        tier({ tierLabel: "无输入视频·1080p", outputPrice: 3.5 }),
      ],
    });
    const item = serializePricingItem(r, "可灵 Kling 4.0", "https://example.com");
    expect(item.entry_price).toBe(3.5);
    expect(item.basis_is_floor).toBe(false);
  });

  it("token 行:entry=input 价、双价直出、口径句与事实卡同款", () => {
    const r = row({
      modality: "text",
      priceUnit: "per_1m_tokens",
      inputPrice: 2,
      outputPrice: 8,
      tiers: [tier({ tierLabel: "0-32k", inputPrice: 2, outputPrice: 8, unit: "per_1m_tokens" })],
    });
    const item = serializePricingItem(r, "DeepSeek V3.2", "https://example.com");
    expect(item.entry_price).toBe(2);
    expect(item.input_price).toBe(2);
    expect(item.output_price).toBe(8);
    expect(item.basis_is_floor).toBe(true);
    expect(item.price_basis).toBe("输入价与输出价分列;上下文分档价见档位表");
    expect(item.unit_label).toBe("元/百万 tokens");
    expect(item.credit_rate).toBeNull();
    expect(item.credit_text).toBeNull();
  });

  it("slug:字典键优先;无字典键回落归一键;可核验四件套透传", () => {
    const dict = serializePricingItem(row(), "x", "https://example.com");
    expect(dict.slug).toBe("kling-4-0");
    const raw = serializePricingItem(
      row({ modelDictKey: null, modelKey: "Org/Kling_4.0" }),
      "x",
      "https://example.com",
    );
    expect(raw.slug).toBe("kling-4-0");
    expect(raw.model_key).toBe("Org/Kling_4.0");
    const item = serializePricingItem(klingVideoRow(), "x", "https://example.com");
    expect(item.data_as_of).toBe("2026-11-27");
    expect(item.source_url).toBe("https://klingai.com/dev/pricing");
    expect(item.source_crawled_at).toBe("2026-11-30T08:00:00.000Z");
  });

  it("归一后无 slug(纯中文键):数据照出,引用地址回落 /pricing/ 不指 404", () => {
    const cn = serializePricingItem(
      row({ modelDictKey: null, modelKey: "腾讯元器", modality: null }),
      "腾讯元器",
      "https://example.com",
    );
    expect(cn.slug).toBe("");
    expect(cn.page_url).toBe("https://example.com/pricing/");
    expect(cn.citation).toContain("https://example.com/pricing/?c=ai");
    expect(cn.entry_price).not.toBeNull();
  });

  it("档位:参数拆结构化字段 snake 形态;聚合源 vendor 展示原文名", () => {
    const r = klingVideoRow({
      tiers: [
        tier({
          tierLabel: "无输入视频·1080p",
          outputPrice: 3.5,
          params: {
            source: "parsed",
            resolution: "1080p",
            hasAudio: false,
            durationSec: 5,
            fps: 30,
          },
        }),
      ],
      providerName: "词元所·博川科技",
      providerKind: "aggregator",
    });
    const item = serializePricingItem(r, "可灵 Kling 4.0", "https://example.com");
    expect(item.tiers[0]?.params).toEqual({
      resolution: "1080p",
      has_audio: false,
      duration_sec: 5,
      fps: 30,
    });
    expect(item.provider_name).toBe("词元所·博川科技");
    expect(item.provider_kind).toBe("aggregator");
  });
});
