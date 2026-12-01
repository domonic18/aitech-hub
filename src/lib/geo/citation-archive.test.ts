/**
 * 公开引用档案页读侧回归(GEO ⑯):公开口径的两条不变量——
 * 被引证据只收「被引且说对」;agent 统计只计命名爬虫(unknown-agent 不进公开面)。
 * 引用示例现算(getV1Model),缺行返回 null 不硬造。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();
vi.mock("@/lib/db", () => ({
  prisma: { statsGeoCitationCheck: { findMany: (...args: unknown[]) => findMany(...args) } },
}));
vi.mock("@/lib/stats/queries-agent", () => ({
  summarizeAgentUsage: vi.fn(async () => [
    { surface: "pricing_mcp", agent: "GPTBot", pv: 12, notFoundPv: 2 },
    { surface: "pricing_mcp", agent: "unknown-agent", pv: 99, notFoundPv: 0 },
    { surface: "model_page", agent: "Claude-User", pv: 7, notFoundPv: 1 },
    { surface: "index_api", agent: "GPTBot", pv: 3, notFoundPv: 0 },
  ]),
}));
const getV1Model = vi.fn();
vi.mock("@/lib/v1/queries", () => ({ getV1Model: (...args: unknown[]) => getV1Model(...args) }));

import {
  agentFetchPublic,
  currentCitationExample,
  listPositiveCitations,
} from "./citation-archive";

beforeEach(() => {
  findMany.mockReset();
  getV1Model.mockReset();
});

describe("listPositiveCitations", () => {
  it("查询层就锚死 cited=1 且 correct=1(公开面只放正面证据)", async () => {
    findMany.mockResolvedValue([
      {
        platform: "chatgpt",
        question: "可灵视频多少钱一秒",
        citedUrl: "https://17aitech.com/pricing/model/kling-4-0/?c=ai",
        sampleDate: new Date("2026-11-28T00:00:00Z"),
      },
    ]);
    const rows = await listPositiveCitations();
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { cited: 1, correct: 1 },
      }),
    );
    expect(rows).toEqual([
      {
        platform: "chatgpt",
        question: "可灵视频多少钱一秒",
        citedUrl: "https://17aitech.com/pricing/model/kling-4-0/?c=ai",
        sampleDate: "2026-11-28",
      },
    ]);
  });
});

describe("agentFetchPublic", () => {
  it("unknown-agent 不进公开面;面别与 agent 聚合按量降序", async () => {
    const usage = await agentFetchPublic(7);
    expect(usage.days).toBe(7);
    expect(usage.totalPv).toBe(22); // 99 条 unknown-agent 全部剔除
    expect(usage.agentCount).toBe(2);
    expect(usage.surfaces).toEqual([
      { surface: "pricing_mcp", pv: 12 },
      { surface: "model_page", pv: 7 },
      { surface: "index_api", pv: 3 },
    ]);
    expect(usage.topAgents).toEqual([
      { agent: "GPTBot", pv: 15 },
      { agent: "Claude-User", pv: 7 },
    ]);
  });
});

describe("currentCitationExample", () => {
  it("命中时透出逐字引用串(现算不写死);缺行返回 null", async () => {
    getV1Model.mockResolvedValue({
      model: {
        display_name: "DeepSeek-V3.2",
        citation: "DeepSeek-V3.2 输入价 ¥2/百万 tokens…(https://17aitech.com/pricing/?c=ai)",
        data_as_of: "2026-12-01",
      },
    });
    const example = await currentCitationExample();
    expect(getV1Model).toHaveBeenCalledWith("deepseek-v3-2");
    expect(example).toMatchObject({ displayName: "DeepSeek-V3.2", dataAsOf: "2026-12-01" });
    expect(example?.citation).toContain("?c=ai");

    getV1Model.mockResolvedValue(null);
    expect(await currentCitationExample()).toBeNull();
  });
});
