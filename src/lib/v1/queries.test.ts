/**
 * /api/v1 查询纯函数单测(GEO 第 4 周批):日期解析 / 筛选 / 增量 / keyset 翻页。
 * 取数函数(listV1Pricing 等)要库,归端到端验证。
 */
import { describe, expect, it } from "vitest";

import { effectiveModality, type PublicModelRow } from "@/lib/pricing/public";

import { applyV1Filters, filterUpdatedSince, pageByCursor, parseV1Date } from "./queries";

function row(overrides: Partial<PublicModelRow> = {}): PublicModelRow {
  return {
    id: "1",
    vendor: "v",
    modelKey: "m",
    currency: "CNY",
    inputPrice: null,
    outputPrice: 1,
    freeTier: null,
    isFree: false,
    contextWindow: null,
    note: null,
    dataAsOf: "2026-11-27",
    sourceUrl: "https://s",
    region: "cn",
    providerKey: "p1",
    providerName: "厂商一",
    providerKind: "official",
    modelDictKey: "m",
    modelGroupKey: null,
    modelDisplayName: "模型",
    modelFamily: null,
    modality: "video",
    priceUnit: "per_second",
    protocols: [],
    tiers: [],
    ...overrides,
  };
}

describe("parseV1Date", () => {
  it("日期与完整 ISO 都可;null/空串/非法 → null(不猜)", () => {
    expect(parseV1Date("2026-01-02")).toEqual(new Date(Date.UTC(2026, 0, 2)));
    expect(parseV1Date("2026-01-02T03:04:05Z")).toBeInstanceOf(Date);
    expect(parseV1Date(null)).toBeNull();
    expect(parseV1Date("")).toBeNull();
    expect(parseV1Date("yesterday")).toBeNull();
  });
});

describe("applyV1Filters", () => {
  const rows = [
    row({
      modelKey: "a",
      modelDictKey: "a",
      providerKey: "p1",
      modality: "video",
      priceUnit: "per_second",
    }),
    row({
      modelKey: "b",
      modelDictKey: "b",
      providerKey: "p2",
      modality: "text",
      priceUnit: "per_1m_tokens",
    }),
  ];

  it("空参数=不过滤", () => {
    expect(applyV1Filters(rows, { provider: null, modality: null, unit: null })).toHaveLength(2);
  });

  it("provider 精确 / modality 生效模态 / unit 各自生效且可组合", () => {
    expect(applyV1Filters(rows, { provider: "p1", modality: null, unit: null })).toHaveLength(1);
    expect(applyV1Filters(rows, { provider: null, modality: "video", unit: null })).toHaveLength(1);
    expect(
      applyV1Filters(rows, { provider: null, modality: null, unit: "per_1m_tokens" }),
    ).toHaveLength(1);
    expect(
      applyV1Filters(rows, { provider: "p2", modality: "text", unit: "per_1m_tokens" }),
    ).toHaveLength(1);
    expect(applyV1Filters(rows, { provider: "p2", modality: "video", unit: null })).toHaveLength(0);
  });

  it("未归一模态按 text 处理(与页面同口径)", () => {
    const raw = row({ modelKey: "c", modelDictKey: "c", modality: null });
    expect(effectiveModality(raw)).toBe("text");
    expect(applyV1Filters([raw], { provider: null, modality: "text", unit: null })).toHaveLength(1);
  });
});

describe("filterUpdatedSince", () => {
  const since = new Date("2026-12-01T00:00:00Z");
  const rows = [
    row({ modelKey: "fresh", modelDictKey: "fresh", sourceCrawledAt: "2026-12-01T08:00:00.000Z" }),
    row({ modelKey: "old", modelDictKey: "old", sourceCrawledAt: "2026-11-01T08:00:00.000Z" }),
    row({ modelKey: "unknown", modelDictKey: "unknown" }),
  ];

  it("无 since = 不过滤(unknown 行保留)", () => {
    expect(filterUpdatedSince(rows, null)).toHaveLength(3);
  });

  it("有 since:只留之后有采集写入的行;无法判定时间的行不返回", () => {
    const out = filterUpdatedSince(rows, since);
    expect(out.map((r) => r.modelKey)).toEqual(["fresh"]);
  });
});

describe("pageByCursor", () => {
  const items = ["a", "b", "c", "d", "e"].map((s) => ({ slug: s }));

  it("无 cursor 取第一页;满页且还有剩余时给 nextCursor", () => {
    const { page, nextCursor } = pageByCursor(items, null, 2);
    expect(page.map((i) => i.slug)).toEqual(["a", "b"]);
    expect(nextCursor).toBe("b");
  });

  it("cursor 之后取下一页;整好到底时 nextCursor=null", () => {
    const p2 = pageByCursor(items, "b", 2);
    expect(p2.page.map((i) => i.slug)).toEqual(["c", "d"]);
    expect(p2.nextCursor).toBe("d");
    const p3 = pageByCursor(items, "d", 2);
    expect(p3.page.map((i) => i.slug)).toEqual(["e"]);
    expect(p3.nextCursor).toBeNull();
  });

  it("行序无关:排序 slug 升序稳定;cursor 越过末行如实给空页(不回头重复)", () => {
    const shuffled = [items[3]!, items[0]!, items[2]!, items[1]!, items[4]!];
    expect(pageByCursor(shuffled, null, 5).page.map((i) => i.slug)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
    expect(pageByCursor(items, "zzz", 2).page).toEqual([]);
  });
});
