/**
 * AI 智能指数的结构化数据(单测锚)。
 *
 * 这页的产出是「一串可被引用的数值」——Dataset + variableMeasured 是机器取数
 * 的入口。两条纪律:空表不产出结构化数据(不宣称没有的数据);时间覆盖与关键
 * 指标必须真的在表里。
 */
import { describe, expect, it } from "vitest";

import { buildAiIndexJsonLd } from "./jsonld";

const daily = [
  {
    date: "2026-11-28",
    capability: 92.5,
    velocity: 3.2,
    acceleration: 0.4,
    intelligenceIndex: 88.1,
    eventCount: 12,
  },
  {
    date: "2026-11-29",
    capability: 93.1,
    velocity: 4.0,
    acceleration: 0.8,
    intelligenceIndex: 90.4,
    eventCount: 15,
  },
];

const topModels = [
  {
    displayName: "Model A",
    organization: "Org",
    eci: 42.5,
    ciLow: 41,
    ciHigh: 44,
    date: "2026-11-01",
  },
];

describe("buildAiIndexJsonLd", () => {
  it("产出 Dataset:时间覆盖 + 关键指标 + 分布入口", () => {
    const ld = buildAiIndexJsonLd({
      url: "https://example.com/ai-index/",
      daily,
      topModels,
      siteName: "一起AI",
    });
    expect(ld).not.toBeNull();
    expect(ld?.["@type"]).toBe("Dataset");
    expect(ld?.temporalCoverage).toBe("2026-11-28/2026-11-29");
    expect(ld?.dateModified).toBe("2026-11-29");
    const measured = JSON.stringify(ld?.variableMeasured);
    expect(measured).toContain("AI 智能指数");
    expect(measured).toContain("90.4");
    expect(measured).toContain("42.5");
  });

  it("全空 → null(不宣称没有的数据)", () => {
    expect(
      buildAiIndexJsonLd({
        url: "https://example.com/ai-index/",
        daily: [],
        topModels: [],
        siteName: "一起AI",
      }),
    ).toBeNull();
  });

  it("能力基线为 null 的日子不编能力指标", () => {
    const ld = buildAiIndexJsonLd({
      url: "https://example.com/ai-index/",
      daily: [{ ...daily[0]!, capability: null }],
      topModels: [],
      siteName: "一起AI",
    });
    expect(JSON.stringify(ld?.variableMeasured)).not.toContain("能力基线");
  });
});
