/**
 * 引用判定器的单测锚(GEO 第 3 周批)。
 *
 * 三条纪律各自有锚:未被引不算错引、被引但数不对算错引、基准档非地板时说「起价」
 * 算口径错引。
 */
import { describe, expect, it } from "vitest";

import { judgeAnswer, normalizeForCompare } from "./citation-judge";

const floorAnchors = { priceTexts: ["¥1/秒"], basisIsFloor: true };
const notFloorAnchors = { priceTexts: ["¥0.4/张"], basisIsFloor: false };

describe("normalizeForCompare", () => {
  it("单位与货币写法归一", () => {
    expect(normalizeForCompare("1 元/秒")).toBe(normalizeForCompare("¥1元每秒"));
  });
});

describe("judgeAnswer", () => {
  it("未被引 → cited=false,correct=null(不是错引)", () => {
    const j = judgeAnswer("可灵 4.0 的价格是每秒 1 元。", floorAnchors);
    expect(j.cited).toBe(false);
    expect(j.correct).toBeNull();
  });

  it("被引且价对得上 → correct=true", () => {
    const j = judgeAnswer(
      "可灵 4.0 视频生成 API 是 1 元/秒(来源 https://17aitech.com/pricing/model/kling-4-0/)",
      floorAnchors,
    );
    expect(j.cited).toBe(true);
    expect(j.citedUrl).toBe("https://17aitech.com/pricing/model/kling-4-0/");
    expect(j.correct).toBe(true);
  });

  it("被引但给了别的数 → correct=false", () => {
    const j = judgeAnswer("可灵 4.0 是 0.5 元/秒,见 https://17aitech.com/", floorAnchors);
    expect(j.cited).toBe(true);
    expect(j.correct).toBe(false);
  });

  it("基准档非地板时说「起价」→ 口径错引", () => {
    const j = judgeAnswer(
      "文生图起价 0.4 元/张(https://17aitech.com/pricing/model/kling-image-4-0/)",
      notFloorAnchors,
    );
    expect(j.correct).toBe(false);
    expect(j.reason).toContain("口径错引");
  });

  it("基准档就是地板时说「最低价」不算错", () => {
    const j = judgeAnswer("可灵 4.0 最低价 1 元/秒(https://17aitech.com/)", floorAnchors);
    expect(j.correct).toBe(true);
  });

  it("同时被引竞品 → 记竞品域", () => {
    const j = judgeAnswer(
      "价格 1 元/秒,见 https://17aitech.com/pricing/ 与 https://example.com/pricing",
      floorAnchors,
    );
    expect(j.competitorCited).toBe("https://example.com/pricing");
  });

  it("无判定锚(比价题)→ 被引但 correct=null,不算错引", () => {
    const j = judgeAnswer("可灵和 Veo 的视频 API 价格对比见 https://17aitech.com/pricing/", {
      priceTexts: [],
      basisIsFloor: true,
    });
    expect(j.cited).toBe(true);
    expect(j.correct).toBeNull();
  });
});
