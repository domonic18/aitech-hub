/**
 * 策展行落库/打标通用编排回归(#347,2026-12-01):生产套餐行 is_pinned=true 后
 * 「成功采集不刷新、失败却照打【待复核】标」——标打得上清不掉,运营侧无法自证。
 * 这里锚两个不变量:刷新与打标对定稿行口径一致(都不碰);行级落库失败带原文日志。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const logWarn = vi.fn();
vi.mock("@/lib/logger", () => ({
  logWarn: (...args: unknown[]) => logWarn(...args),
}));

import { markCuratedSourceStale, persistCuratedRows } from "./curated-persist";

const NOW = new Date("2026-12-01T00:00:00Z");

describe("persistCuratedRows", () => {
  beforeEach(() => logWarn.mockClear());

  it("人工定稿行 untouched 不覆盖,可刷新行照常刷", async () => {
    const update = vi.fn().mockResolvedValue({});
    const create = vi.fn().mockResolvedValue({});
    const tally = await persistCuratedRows(
      [
        { vendor: "腾讯云", planName: "Lite" },
        { vendor: "腾讯云", planName: "Pro" },
      ],
      {
        keyOf: (r) => ({ vendor: r.vendor, key: r.planName }),
        listExisting: async () => [
          { id: BigInt(1), vendor: "腾讯云", key: "Lite", status: "enabled", isPinned: true },
          { id: BigInt(2), vendor: "腾讯云", key: "Pro", status: "pending", isPinned: false },
        ],
        create,
        update,
      },
    );
    expect(tally).toEqual({ created: 0, refreshed: 1, untouched: 1, failed: 0 });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(BigInt(2), { vendor: "腾讯云", planName: "Pro" });
    expect(create).not.toHaveBeenCalled();
  });

  it("行级失败计数并带原文日志(vendor/key/error)", async () => {
    const update = vi.fn().mockRejectedValue(new Error("Data too long for column 'quota_desc'"));
    const tally = await persistCuratedRows([{ vendor: "腾讯云", planName: "Pro" }], {
      keyOf: (r) => ({ vendor: r.vendor, key: r.planName }),
      listExisting: async () => [
        { id: BigInt(2), vendor: "腾讯云", key: "Pro", status: "pending", isPinned: false },
      ],
      create: vi.fn().mockResolvedValue({}),
      update,
    });
    expect(tally.failed).toBe(1);
    expect(logWarn).toHaveBeenCalledWith(
      "pricing.curated_persist_failed",
      expect.objectContaining({
        vendor: "腾讯云",
        key: "Pro",
        error: expect.stringContaining("Data too long"),
      }),
    );
  });
});

describe("markCuratedSourceStale", () => {
  it("人工定稿行不打标(#347:标打得上清不掉的根因),其余行照打", async () => {
    const updateNote = vi.fn().mockResolvedValue({});
    const stamped = await markCuratedSourceStale(
      "https://example.com/plan",
      NOW,
      async () => [
        { id: BigInt(1), note: null, isPinned: true },
        { id: BigInt(2), note: "老注记", isPinned: false },
      ],
      updateNote,
    );
    expect(stamped).toBe(1);
    expect(updateNote).toHaveBeenCalledTimes(1);
    expect(updateNote).toHaveBeenCalledWith(BigInt(2), "【待复核 2026-12-01 爬取失败】老注记");
  });
});
