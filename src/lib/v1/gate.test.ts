/**
 * /api/v1 门禁纯函数单测(GEO 第 4 周批):ETag 稳定性 / 304 判定的弱强形态 /
 * 配额常量。consumeV1Quota 走 Redis,归端到端验证,不在单测覆盖。
 */
import { describe, expect, it } from "vitest";

import { etagOf, notModified, V1_CACHE_MAX_AGE, V1_DAILY_QUOTA, V1_MCP_DAILY_QUOTA } from "./gate";

describe("etagOf", () => {
  it("同串同 ETag;带引号(强 ETag 形态)", () => {
    expect(etagOf("hello")).toBe(etagOf("hello"));
    expect(etagOf("hello")).toMatch(/^"[0-9a-f]{32}"$/);
  });

  it("异串异 ETag", () => {
    expect(etagOf("a")).not.toBe(etagOf("b"));
  });
});

describe("notModified", () => {
  const etag = '"abc123"';

  it("精确命中 / W/ 弱形态 / 多值列表", () => {
    expect(notModified(etag, etag)).toBe(true);
    expect(notModified(`W/${etag}`, etag)).toBe(true);
    expect(notModified(`"x", ${etag}, "y"`, etag)).toBe(true);
  });

  it("未带 If-None-Match / 值不相等 → 未命中", () => {
    expect(notModified(null, etag)).toBe(false);
    expect(notModified('"other"', etag)).toBe(false);
  });
});

describe("常量", () => {
  it("配额与缓存时长(plan §5.2 初值;MCP 池决策 3 初值)", () => {
    expect(V1_DAILY_QUOTA).toBe(5000);
    expect(V1_MCP_DAILY_QUOTA).toBe(1000);
    expect(V1_CACHE_MAX_AGE).toBe(300);
  });
});
