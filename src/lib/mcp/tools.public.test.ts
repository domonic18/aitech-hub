/**
 * 公开 MCP 工具面单测(GEO 第 5 周批):agent 名判定 / tools/call 配额判定 /
 * 三只工具经 InMemoryTransport 端到端——出参 JSON 可解析、citation 原样透传、
 * 台账口径(命中→ok / 未知 slug→not_found / DB 故障→error,绝不冒充)是锚。
 * 取数与台账 IO 全 mock(零真库)。
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const { getV1Model, getV1Index, ingestAgentFetch } = vi.hoisted(() => ({
  getV1Model: vi.fn(),
  getV1Index: vi.fn(),
  ingestAgentFetch: vi.fn(),
}));

vi.mock("@/lib/v1/queries", () => ({
  getV1Model: getV1Model,
  getV1Index: getV1Index,
  parseV1Date: (raw: string | null) => {
    if (raw === null || raw === "") return null;
    const t = Date.parse(raw);
    return Number.isNaN(t) ? null : new Date(t);
  },
}));
vi.mock("@/lib/stats/ingest", () => ({ ingestAgentFetch }));

import { createPublicMcpServer, isToolsCallBody, mcpAgentName, publicTools } from "./tools.public";
import type { V1PricingItem } from "@/lib/v1/serialize";

/** 取第一个文本块的内容(CallToolResult.content 是联合类型) */
function textOf(result: { content: Array<{ type: string }> }): string {
  const first = result.content[0] as { type: string; text?: string } | undefined;
  return first?.text ?? "";
}

function item(overrides: Partial<V1PricingItem> = {}): V1PricingItem {
  return {
    model_key: "DeepSeek-V3.2",
    slug: "deepseek-v3-2",
    display_name: "DeepSeek V3.2",
    provider_key: "deepseek",
    provider_name: "DeepSeek",
    provider_kind: "official",
    vendor: "DeepSeek",
    modality: "text",
    price_unit: "per_m_token",
    unit_label: "元/百万 tokens",
    currency: "CNY",
    entry_price: 2,
    input_price: 2,
    output_price: 8,
    price_basis: "输入价(标准档,每百万 tokens)",
    is_entry_price: true,
    basis_is_floor: true,
    tiers: [],
    credit_rate: null,
    credit_text: null,
    free_tier: null,
    is_free: false,
    context_window: "128K",
    data_as_of: "2026-12-01",
    source_url: "https://api.deepseek.com/pricing",
    source_crawled_at: "2026-11-30T10:00:00.000Z",
    license: "CC BY 4.0",
    citation:
      "DeepSeek V3.2(文本):输入 2 元/百万 tokens。来源 https://example.com/pricing/model/deepseek-v3-2/?c=ai",
    page_url: "https://example.com/pricing/model/deepseek-v3-2/",
    ...overrides,
  };
}

const DAY_MS = 86_400_000;

async function connect() {
  const server = createPublicMcpServer({ agentName: "test-agent" });
  const client = new Client({ name: "test-client", version: "0.0.1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(clientTransport), client.connect(serverTransport)]);
  return { server, client };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("mcpAgentName", () => {
  it("命名爬虫照 bots.ts 名单;其余取 UA 首个产品 token", () => {
    expect(mcpAgentName("GPTBot/1.0 (+https://openai.com/gptbot)")).toBe("GPTBot");
    expect(mcpAgentName("mcp-cli/1.2")).toBe("mcp-cli");
    expect(mcpAgentName("Claude-User (research@anthropic.com)")).toBe("Claude-User");
    expect(mcpAgentName("Mozilla/5.0 (Macintosh)")).toBe("Mozilla");
  });

  it("UA 空/纯符号 → unknown-agent;超长 token 截到库列宽 50", () => {
    expect(mcpAgentName(null)).toBe("unknown-agent");
    expect(mcpAgentName("")).toBe("unknown-agent");
    expect(mcpAgentName("((()))/1.0")).toBe("unknown-agent");
    expect(mcpAgentName(`${"a".repeat(60)}/1.0`).length).toBe(50);
  });
});

describe("isToolsCallBody", () => {
  it("tools/call 算;握手/通知/响应/batch 内无 tools/call 不算", () => {
    expect(isToolsCallBody({ method: "tools/call", params: { name: "get_model_pricing" } })).toBe(
      true,
    );
    expect(isToolsCallBody({ method: "initialize" })).toBe(false);
    expect(isToolsCallBody({ method: "tools/list" })).toBe(false);
    expect(isToolsCallBody({ method: "notifications/initialized" })).toBe(false);
    expect(isToolsCallBody({ id: 1, result: {} })).toBe(false);
    expect(isToolsCallBody([{ method: "initialize" }, { method: "tools/call" }])).toBe(true);
    expect(isToolsCallBody([{ method: "initialize" }])).toBe(false);
    expect(isToolsCallBody("garbage")).toBe(false);
    expect(isToolsCallBody(null)).toBe(false);
  });
});

describe("工具面 schema", () => {
  it("compare 的 slugs 2~5 个;get_model_pricing 的 slug 必填有界", () => {
    const schemaOf = (name: string) =>
      z.object(publicTools({ agentName: "x" }).find((t) => t.name === name)!.inputSchema);
    expect(schemaOf("compare_model_pricing").safeParse({ slugs: ["a"] }).success).toBe(false);
    expect(schemaOf("compare_model_pricing").safeParse({ slugs: ["a", "b"] }).success).toBe(true);
    expect(schemaOf("compare_model_pricing").safeParse({ slugs: Array(6).fill("a") }).success).toBe(
      false,
    );
    expect(schemaOf("get_model_pricing").safeParse({}).success).toBe(false);
    expect(schemaOf("get_model_pricing").safeParse({ slug: "deepseek-v3-2" }).success).toBe(true);
    expect(schemaOf("get_index_daily").safeParse({ from: "2026-1-1" }).success).toBe(false);
    expect(schemaOf("get_index_daily").safeParse({ from: "2026-01-01" }).success).toBe(true);
  });
});

describe("get_model_pricing", () => {
  it("命中:主报价 + 其他渠道摘要;台账记 ok", async () => {
    // 主报价与其余渠道靠对象同引用区分(getV1Model 的真实保证:mapping 同行)
    const primary = item();
    const other = item({
      vendor: "阿里云百炼",
      provider_name: "阿里云",
      provider_kind: "aggregator",
      entry_price: 4,
      citation: "另一家渠道的引用串",
    });
    getV1Model.mockResolvedValue({ model: primary, quotes: [primary, other] });
    const { client } = await connect();
    const res = (await client.callTool({
      name: "get_model_pricing",
      arguments: { slug: "deepseek-v3-2" },
    })) as { isError?: boolean; content: Array<{ type: string }> };
    expect(res.isError).toBeFalsy();
    const parsed = JSON.parse(textOf(res)) as {
      model: V1PricingItem;
      other_vendors: Array<{ vendor: string; citation: string }>;
    };
    expect(parsed.model.slug).toBe("deepseek-v3-2");
    expect(parsed.model.citation).toContain("?c=ai");
    expect(parsed.other_vendors).toEqual([
      {
        vendor: "阿里云百炼",
        provider_name: "阿里云",
        provider_kind: "aggregator",
        entry_price: 4,
        unit_label: "元/百万 tokens",
        currency: "CNY",
        citation: "另一家渠道的引用串",
      },
    ]);
    expect(ingestAgentFetch).toHaveBeenCalledWith(
      { surface: "pricing_mcp", entityKind: "model", entityKey: "deepseek-v3-2" },
      "test-agent",
      "ok",
    );
  });

  it("未知 slug:not_found 且台账记 not_found;entityKey 洗成可入库键", async () => {
    getV1Model.mockResolvedValue(null);
    const { client } = await connect();
    const res = (await client.callTool({
      name: "get_model_pricing",
      arguments: { slug: "GPT 5.2!" },
    })) as { isError?: boolean; content: Array<{ type: string }> };
    expect(res.isError).toBe(true);
    const parsed = JSON.parse(textOf(res)) as { ok: boolean; code: string; message: string };
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe("not_found");
    expect(parsed.message).toContain("GPT 5.2!");
    expect(ingestAgentFetch).toHaveBeenCalledWith(
      { surface: "pricing_mcp", entityKind: "model", entityKey: "gpt-5.2" },
      "test-agent",
      "not_found",
    );
  });

  it("取数抛错:台账记 error(绝不冒充 not_found),出参可重试", async () => {
    getV1Model.mockRejectedValue(new Error("db down"));
    const { client } = await connect();
    const res = (await client.callTool({
      name: "get_model_pricing",
      arguments: { slug: "deepseek-v3-2" },
    })) as { isError?: boolean; content: Array<{ type: string }> };
    expect(res.isError).toBe(true);
    const parsed = JSON.parse(textOf(res)) as { code: string; retryable: boolean };
    expect(parsed.code).toBe("INTERNAL");
    expect(parsed.retryable).toBe(true);
    expect(ingestAgentFetch).toHaveBeenCalledWith(
      { surface: "pricing_mcp", entityKind: "model", entityKey: "deepseek-v3-2" },
      "test-agent",
      "error",
    );
  });
});

describe("compare_model_pricing", () => {
  it("部分未收录:comparison 带口径句与 citation,missing 如实列出;逐实体记台账", async () => {
    getV1Model.mockImplementation(async (slug: string) =>
      slug === "nope-model" ? null : { model: item({ slug }), quotes: [item({ slug })] },
    );
    const { client } = await connect();
    const res = (await client.callTool({
      name: "compare_model_pricing",
      arguments: { slugs: ["deepseek-v3-2", "glm-5", "nope-model"] },
    })) as { isError?: boolean; content: Array<{ type: string }> };
    expect(res.isError).toBeFalsy();
    const parsed = JSON.parse(textOf(res)) as {
      comparison: Array<{ slug: string; basis_is_floor: boolean; citation: string }>;
      missing: string[];
    };
    expect(parsed.comparison.map((r) => r.slug)).toEqual(["deepseek-v3-2", "glm-5"]);
    expect(parsed.comparison[0]!.basis_is_floor).toBe(true);
    expect(parsed.comparison[0]!.citation).toContain("?c=ai");
    expect(parsed.missing).toEqual(["nope-model"]);
    const statuses = ingestAgentFetch.mock.calls.map((c) => [
      (c[0] as { entityKey: string }).entityKey,
      c[2],
    ]);
    expect(statuses).toEqual([
      ["deepseek-v3-2", "ok"],
      ["glm-5", "ok"],
      ["nope-model", "not_found"],
    ]);
  });

  it("全部未收录:not_found", async () => {
    getV1Model.mockResolvedValue(null);
    const { client } = await connect();
    const res = (await client.callTool({
      name: "compare_model_pricing",
      arguments: { slugs: ["a-model", "b-model"] },
    })) as { isError?: boolean; content: Array<{ type: string }> };
    expect(res.isError).toBe(true);
    const body = JSON.parse(textOf(res)) as { code: string; message: string };
    expect(body.code).toBe("not_found");
    expect(body.message).toContain("a-model");
  });
});

describe("get_index_daily", () => {
  it("缺省最近 30 天;series 透传;ECI 只回 top10 + 总数;台账记 index_api", async () => {
    getV1Index.mockResolvedValue({
      series: [
        {
          date: "2026-12-01",
          capability: 900,
          velocity: 1.2,
          acceleration: 0.1,
          intelligence_index: 800,
          event_count: 5,
        },
      ],
      models: Array.from({ length: 12 }, (_, i) => ({
        model: `m${i}`,
        display_name: `M${i}`,
        organization: null,
        country: null,
        accessibility_group: null,
        eci: 1000 - i,
        ci_low: null,
        ci_high: null,
        eci_date: "2026-12-01",
      })),
    });
    const { client } = await connect();
    const res = (await client.callTool({
      name: "get_index_daily",
      arguments: {},
    })) as { content: Array<{ type: string }> };
    const parsed = JSON.parse(textOf(res)) as {
      range: { from: string; to: string };
      series: unknown[];
      eci: { models_total: number; top: unknown[] };
    };
    const [from, to] = getV1Index.mock.calls[0] as [Date, Date];
    expect(to.getTime() - from.getTime()).toBe(30 * DAY_MS);
    expect(parsed.series).toHaveLength(1);
    expect(parsed.eci.models_total).toBe(12);
    expect(parsed.eci.top).toHaveLength(10);
    expect(parsed.eci.top[0]).toMatchObject({ model: "m0", eci: 1000 });
    expect(ingestAgentFetch).toHaveBeenCalledWith(
      { surface: "index_api", entityKind: "none", entityKey: "" },
      "test-agent",
      "ok",
    );
  });

  it("跨度超一年按截止日回截", async () => {
    getV1Index.mockResolvedValue({ series: [], models: [] });
    const { client } = await connect();
    await client.callTool({
      name: "get_index_daily",
      arguments: { from: "2020-01-01", to: "2026-06-01" },
    });
    const [from, to] = getV1Index.mock.calls[0] as [Date, Date];
    expect(to.getTime() - from.getTime()).toBe(366 * DAY_MS);
  });

  it("取数抛错:台账记 error", async () => {
    getV1Index.mockRejectedValue(new Error("db down"));
    const { client } = await connect();
    const res = (await client.callTool({
      name: "get_index_daily",
      arguments: {},
    })) as { isError?: boolean; content: Array<{ type: string }> };
    expect(res.isError).toBe(true);
    expect(ingestAgentFetch).toHaveBeenCalledWith(
      { surface: "index_api", entityKind: "none", entityKey: "" },
      "test-agent",
      "error",
    );
  });
});
