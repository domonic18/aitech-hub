/**
 * 牌价维度页的路径与 slug 形态(单测锚)。
 *
 * 路径构造唯一出口:页面、sitemap、llms.txt、结构化数据都从这里取地址——
 * 任一处手拼就会分叉,而分叉的地址不会被任何报错拦住(同 seo/routes.ts 的纪律)。
 */
import { describe, expect, it } from "vitest";

import { isPricingSlug, modelPagePath, providerPagePath } from "./paths";

describe("维度页路径", () => {
  it("模型页 / 厂商页路径形如 /pricing/<类>/<slug>/", () => {
    expect(modelPagePath("kling-4-0")).toBe("/pricing/model/kling-4-0/");
    expect(providerPagePath("kuaishou-kling")).toBe("/pricing/provider/kuaishou-kling/");
  });
});

describe("isPricingSlug", () => {
  it("认小写字母数字与连字符", () => {
    expect(isPricingSlug("kling-4-0")).toBe(true);
    expect(isPricingSlug("deepseek-v3-2")).toBe(true);
    expect(isPricingSlug("qwen3")).toBe(true);
  });

  it("拒绝大写/点/下划线/斜杠/空(这些形态不是我们发的地址)", () => {
    expect(isPricingSlug("Kling-4-0")).toBe(false);
    expect(isPricingSlug("kling_4_0")).toBe(false);
    expect(isPricingSlug("kling.4.0")).toBe(false);
    expect(isPricingSlug("kling/4-0")).toBe(false);
    expect(isPricingSlug("")).toBe(false);
    expect(isPricingSlug("-kling")).toBe(false);
    expect(isPricingSlug("kling-")).toBe(false);
  });
});
