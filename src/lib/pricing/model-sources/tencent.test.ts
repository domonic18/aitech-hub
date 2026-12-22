/**
 * 腾讯云混元定价解析单测(2026-12-22 TokenHub 改版):golden 样本为真实页面裁剪。
 * 锚点:在线推理场景下 语言模型/多模态理解模型 表、地区 tab 只取 is-active(广州)、
 * 混元家族过滤、条件/峰谷非「-」行跳过、调用参数多别名入 note、上下文取
 * TokenHub 模型列表「上下文窗口（Token）」列。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  applyTencentContexts,
  matchTencentContext,
  parseTencentHunyuan,
  parseTencentModelContexts,
} from "./tencent";

const NOW = new Date("2026-12-22T00:00:00Z");
const URL = "https://cloud.tencent.com/document/product/1823/130055";

function readPricing(): string {
  return readFileSync(
    join(__dirname, "..", "__fixtures__", "tencent-tokenhub-pricing.html"),
    "utf8",
  );
}

function readModels(): string {
  return readFileSync(
    join(__dirname, "..", "__fixtures__", "tencent-tokenhub-models.html"),
    "utf8",
  );
}

describe("parseTencentHunyuan", () => {
  it("只收混元家族 + 广州(active)tab:共 12 行", () => {
    const rows = parseTencentHunyuan(readPricing(), URL, NOW);
    expect(rows.map((r) => r.modelKey)).toEqual([
      "hy4-flash",
      "hy4",
      "hy4-preview",
      "hy3",
      "hy-mt3-pro",
      "hy-mt3-plus",
      "hy-mt3-lite",
      "hunyuan-role-latest",
      "hy-role",
      "HY-Vision-2.0-Instruct",
      "HY-Vision-1.5-Thinking",
      "HY-Vision-Video",
    ]);
  });

  it("行价/缓存价来自 推理输入/推理输出/缓存命中 列", () => {
    const rows = parseTencentHunyuan(readPricing(), URL, NOW);
    const flash = rows.find((r) => r.modelKey === "hy4-flash")!;
    expect(flash.inputPrice).toBe(0.5);
    expect(flash.outputPrice).toBe(2);
    expect(flash.tiers?.[0]?.cachePrice).toBe(0.02);
    expect(flash.tiers?.[0]?.unit).toBe("per_1m_tokens");
    expect(flash.providerKey).toBe("tencent-cloud");
    expect(flash.region).toBe("cn");
    expect(flash.freeTier).toBeNull();
    const lite = rows.find((r) => r.modelKey === "hy-mt3-lite")!;
    expect(lite.inputPrice).toBe(0.3);
    expect(lite.outputPrice).toBe(1.2);
    expect(lite.tiers?.[0]?.cachePrice).toBeNull(); // 「-」不臆测
  });

  it("多调用参数别名入 note(模型键取首个 id)", () => {
    const rows = parseTencentHunyuan(readPricing(), URL, NOW);
    const mt = rows.find((r) => r.modelKey === "hy-mt3-pro")!;
    expect(mt.note).toContain("含别名 hy-mt2-pro");
    expect(mt.note).toContain("2026-12-22");
  });

  it("多模态理解模型表无调用参数列,模型键用显示名", () => {
    const rows = parseTencentHunyuan(readPricing(), URL, NOW);
    const vision = rows.find((r) => r.modelKey === "HY-Vision-2.0-Instruct")!;
    expect(vision.inputPrice).toBe(7.5);
    expect(vision.outputPrice).toBe(17.5);
  });

  it("非混元模型(DeepSeek/GLM/MiniMax)与峰谷/条件行不落库", () => {
    const rows = parseTencentHunyuan(readPricing(), URL, NOW);
    for (const r of rows) {
      expect(r.modelKey.toLowerCase()).toMatch(/^(hy\d|hy-|hunyuan)/);
    }
    expect(rows.some((r) => r.modelKey.startsWith("deepseek"))).toBe(false);
  });

  it("页面改版(无价格表)时抛错,不静默返回空", () => {
    expect(() => parseTencentHunyuan("<div></div>", URL, NOW)).toThrow(/页面可能改版/);
  });
});

describe("TokenHub 模型列表页 → 上下文(伴生页)", () => {
  it("模型名/调用参数别名 → 上下文窗口", () => {
    const map = parseTencentModelContexts(readModels());
    expect(matchTencentContext("hy4-flash", map)).toBe("1M");
    expect(matchTencentContext("hy3", map)).toBe("256k");
    expect(matchTencentContext("HY-Vision-1.5-Thinking", map)).toBe("40k");
    expect(matchTencentContext("hunyuan-t1-vision-20250916", map)).toBe("40k");
    expect(matchTencentContext("hy-vision-2.0-instruct", map)).toBe("44k");
    expect(matchTencentContext("不存在的模型", map)).toBeNull();
  });

  it("文档名带日期后缀时前缀兜底", () => {
    const map = parseTencentModelContexts(readModels());
    expect(matchTencentContext("hunyuan-t1-vision", map)).toBe("40k");
  });

  it("给牌价行补上下文", () => {
    const rows = parseTencentHunyuan(readPricing(), URL, NOW);
    const patched = applyTencentContexts(rows, parseTencentModelContexts(readModels()));
    const byKey = new Map(patched.map((r) => [r.modelKey, r.contextWindow]));
    expect(byKey.get("hy4-flash")).toBe("1M");
    expect(byKey.get("hy3")).toBe("256K");
    expect(byKey.get("hy-mt3-pro")).toBe("8K");
    expect(byKey.get("HY-Vision-Video")).toBe("32K");
  });
});
