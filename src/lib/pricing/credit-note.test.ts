/**
 * 积分口径注记的格式与解析(单测锚)。
 *
 * 这条格式是「采集写 → 读侧复述口径」的唯一通道:解析不出来,事实卡就退回
 * 通用口径句(宁可泛一点,不可说错)。故格式与解析必须同进同退。
 */
import { describe, expect, it } from "vitest";

import { formatCreditNote, parseCreditNote } from "./credit-note";

describe("formatCreditNote / parseCreditNote(往返一致)", () => {
  it("可灵视频形态往返", () => {
    const note = formatCreditNote({
      day: "2026-11-27",
      model: "Kling 4.0",
      label: "无输入视频·720p",
      credits: 1,
      per: "积分/秒",
      rate: 1,
    });
    expect(note).toBe(
      "[官方页爬虫 2026-11-27] Kling 4.0 · 无输入视频·720p(1 积分/秒,1 积分 = 1 元)",
    );
    expect(parseCreditNote(note)).toEqual({
      day: "2026-11-27",
      model: "Kling 4.0",
      label: "无输入视频·720p",
      credits: 1,
      per: "积分/秒",
      rate: 1,
    });
  });

  it("可灵图片形态:小数积分单价往返", () => {
    const note = formatCreditNote({
      day: "2026-11-27",
      model: "Kling Image 4.0",
      label: "文生图·1024×1536",
      credits: 16,
      per: "积分/张",
      rate: 0.025,
    });
    expect(parseCreditNote(note)).toEqual({
      day: "2026-11-27",
      model: "Kling Image 4.0",
      label: "文生图·1024×1536",
      credits: 16,
      per: "积分/张",
      rate: 0.025,
    });
  });

  it("无单价的注记也能往返(rate=null)", () => {
    const note = formatCreditNote({
      day: "2026-11-27",
      model: "X",
      label: "默认",
      credits: 2,
      per: "积分/次",
      rate: null,
    });
    expect(parseCreditNote(note)?.rate).toBeNull();
  });
});

describe("parseCreditNote(认不出就 null,绝不猜)", () => {
  it("非本格式 / 空 / null → null", () => {
    expect(parseCreditNote("[官方页爬虫 2026-11-25] 混元刊例价(每百万 tokens)")).toBeNull();
    expect(parseCreditNote("")).toBeNull();
    expect(parseCreditNote(null)).toBeNull();
    expect(parseCreditNote(undefined)).toBeNull();
  });
});
