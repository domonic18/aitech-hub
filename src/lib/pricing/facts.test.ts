/**
 * 牌价事实卡与引用串(单测锚)。
 *
 * 这条链是「AI 抄我们的价」的最后一道闸:口径错一次,后面 AI 会学会错着引我们。
 * 故重点锚三件事:
 * - 基准档认不出/与行价对不上 → 降级到通用口径句(**不猜**);
 * - 事实卡与引用串的口径措辞同源(一处改,两处一起变);
 * - 引用串带 ?c=ai 回链标记(被引 → 回访可归因)。
 */
import { describe, expect, it } from "vitest";

import {
  buildCitation,
  buildFactItems,
  buildQuoteFacts,
  PRICE_BASIS_NOTE,
  quotePriceText,
} from "./facts";
import type { PublicModelRow, PublicTierRow } from "./public";

/** 造一行牌价(只填事实卡用得到的字段) */
function row(over: Partial<PublicModelRow> = {}): PublicModelRow {
  return {
    id: "1",
    vendor: "快手可灵",
    modelKey: "kling-4-0",
    currency: "CNY",
    inputPrice: null,
    outputPrice: 1,
    freeTier: null,
    isFree: false,
    contextWindow: null,
    note: null,
    dataAsOf: "2026-11-27",
    sourceUrl: "https://klingai.com/document-api/pricing/base/video",
    region: "cn",
    providerKey: "kuaishou-kling",
    providerName: "快手可灵",
    providerKind: "official",
    modelDictKey: "kling-4-0",
    modelGroupKey: null,
    modelDisplayName: "kling-4-0",
    modelFamily: "kling",
    modality: "video",
    priceUnit: "per_second",
    protocols: [],
    tiers: [],
    ...over,
  };
}

function tier(over: Partial<PublicTierRow> = {}): PublicTierRow {
  return {
    tierLabel: "无输入视频·720p",
    inputPrice: null,
    outputPrice: 1,
    cachePrice: null,
    minTokens: null,
    maxTokens: null,
    unit: "per_second",
    currency: "CNY",
    params: null,
    ...over,
  };
}

const KLING_NOTE = "[官方页爬虫 2026-11-27] Kling 4.0 · 无输入视频·720p(1 积分/秒,1 积分 = 1 元)";

describe("buildQuoteFacts(基准口径)", () => {
  it("认得出基准档:能力 × 分辨率 + 积分口径", () => {
    const facts = buildQuoteFacts(
      row({
        note: KLING_NOTE,
        tiers: [tier(), tier({ tierLabel: "无输入视频·1080p", outputPrice: 1.5 })],
      }),
    );
    expect(facts.basis).toEqual({ capability: "无输入视频", resolution: "720p" });
    expect(facts.basisText).toBe("基准:无输入视频 × 720p(非全档最低价)");
    expect(facts.creditText).toBe("官方口径 1 积分 = 1 元");
  });

  it("基准档价与行价对不上 → 降级(不拿旧口径当新口径)", () => {
    const facts = buildQuoteFacts(
      row({ note: KLING_NOTE, outputPrice: 2, tiers: [tier({ outputPrice: 1 })] }),
    );
    expect(facts.basis).toBeNull();
    expect(facts.basisText).toBe(PRICE_BASIS_NOTE);
    // 积分口径仍照抄(note 记的是这一行用的单价)
    expect(facts.creditText).toBe("官方口径 1 积分 = 1 元");
  });

  it("note 不是积分格式 → 无具体基准,只给通用口径句", () => {
    const facts = buildQuoteFacts(
      row({ note: "[官方页爬虫 2026-11-25] 混元刊例价(每百万 tokens)" }),
    );
    expect(facts.basis).toBeNull();
    expect(facts.basisText).toBe(PRICE_BASIS_NOTE);
    expect(facts.creditText).toBeNull();
  });

  it("文本模型(token 系):双价分列,不谈基准档", () => {
    const facts = buildQuoteFacts(
      row({
        vendor: "DeepSeek",
        modelKey: "deepseek-v3-2",
        priceUnit: "per_1m_tokens",
        modality: "text",
        inputPrice: 2,
        outputPrice: 8,
        note: null,
        providerKey: "deepseek",
        providerName: "DeepSeek 深度求索",
      }),
    );
    expect(facts.tokenPriced).toBe(true);
    expect(facts.basis).toBeNull();
    expect(facts.basisText).toContain("输入价与输出价分列");
    expect(quotePriceText(facts)).toBe("输入价 ¥2/百万 tokens、输出价 ¥8/百万 tokens");
  });
});

describe("buildFactItems 与 buildCitation(口径同源 + 回链标记)", () => {
  it("事实卡与引用串用同一份口径措辞", () => {
    const r = row({ note: KLING_NOTE, tiers: [tier()] });
    const facts = buildQuoteFacts(r);
    const items = buildFactItems({ row: r, facts });
    const basisItem = items.find((i) => i.label === "计价口径");
    expect(basisItem?.value).toBe(facts.basisText);
    const citation = buildCitation({
      displayName: "Kling 4.0",
      providerName: "快手可灵",
      modality: "video",
      facts,
      path: "/pricing/model/kling-4-0/",
    });
    expect(citation).toContain("基准:无输入视频 × 720p");
    expect(citation).toContain("官方口径 1 积分 = 1 元");
    expect(citation).toContain("数据截至 2026-11-27");
  });

  it("引用串带 ?c=ai 回链标记(带参 URL 不与无参争同一页)", () => {
    const facts = buildQuoteFacts(row({ note: KLING_NOTE, tiers: [tier()] }));
    const citation = buildCitation({
      displayName: "Kling 4.0",
      providerName: "快手可灵",
      modality: "video",
      facts,
      path: "/pricing/model/kling-4-0/",
    });
    expect(citation).toContain("/pricing/model/kling-4-0/?c=ai");
    expect(citation).not.toContain("?c=ai&");
  });

  it("文本模型的引用串给双价与单位", () => {
    const facts = buildQuoteFacts(
      row({
        priceUnit: "per_1m_tokens",
        modality: "text",
        inputPrice: 2,
        outputPrice: 8,
        note: null,
      }),
    );
    const citation = buildCitation({
      displayName: "DeepSeek V3.2",
      providerName: "DeepSeek 深度求索",
      modality: "text",
      facts,
      path: "/pricing/model/deepseek-v3-2/",
    });
    expect(citation).toContain("输入价 ¥2/百万 tokens、输出价 ¥8/百万 tokens");
    expect(citation).not.toContain("基准档价");
  });
});
