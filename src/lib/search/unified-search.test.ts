/**
 * 三域统一检索单测(K1/M20):prisma 与语义层(query-embedding/embedding-repo)
 * 打桩,钉死三域 where 口径(visible+AI 终态 / PUBLISHED / display)、逐词 OR
 * insensitive、候选 take 与组限量截断、空词项短路不查库、语义降级不触向量榜、
 * 混合检索纯语义补取(同可见性、semanticOnly 标、total 并入)、
 * loadCitationBodies 只取 picks 大字段。
 */
import { describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  tgFindMany: vi.fn(),
  tgCount: vi.fn(),
  postFindMany: vi.fn(),
  postCount: vi.fn(),
  repoFindMany: vi.fn(),
  repoCount: vi.fn(),
  pricingFindMany: vi.fn(),
  pricingCount: vi.fn(),
  tierFindMany: vi.fn(),
  postBodies: vi.fn(),
  repoBodies: vi.fn(),
  embedQuery: vi.fn(),
  topVec: vi.fn(),
}));

vi.mock("../db", () => ({
  prisma: {
    telegram: {
      findMany: hoisted.tgFindMany,
      count: hoisted.tgCount,
    },
    post: {
      findMany: hoisted.postFindMany,
      count: hoisted.postCount,
    },
    githubRepo: {
      findMany: hoisted.repoFindMany,
      count: hoisted.repoCount,
    },
    modelPricing: {
      findMany: hoisted.pricingFindMany,
      count: hoisted.pricingCount,
    },
    modelPricingTier: { findMany: hoisted.tierFindMany },
    $transaction: vi.fn((ops: unknown[]) => Promise.all(ops)),
  },
  isP2002: () => false,
}));
vi.mock("./query-embedding", () => ({ embedQueryForSearch: hoisted.embedQuery }));
vi.mock("./embedding-repo", () => ({ topVectorMatches: hoisted.topVec }));

import { buildTermOr, searchAll } from "./unified-search";
import { fuseDomain } from "./fuse-domain";
import { loadCitationBodies } from "./citation-bodies";
import { EMBED_SOURCES, SEARCH_SOURCES } from "./sources";

function pricingPrismaRow() {
  return {
    id: BigInt(1),
    vendor: "DeepSeek",
    modelKey: "deepseek-v3",
    currency: "CNY",
    inputPrice: 2,
    outputPrice: 8,
    freeTier: "新用户赠送 500 万 tokens",
    isFree: false,
    contextWindow: "128K",
    note: null,
    dataAsOf: new Date("2026-12-20T00:00:00Z"),
    sourceUrl: "https://example.com",
    updatedAt: new Date("2026-12-24T00:00:00Z"),
    region: "cn",
    priceUnit: "per_1m_tokens",
    provider: { key: "deepseek", name: "DeepSeek", sourceKind: "official" },
    model: {
      modelKey: "deepseek-v3",
      displayName: "DeepSeek V3",
      family: "deepseek-v3",
      modality: "text",
      groupKey: "text::deepseek-v3",
    },
  };
}

function reset(rows: {
  telegram?: unknown[];
  post?: unknown[];
  repo?: unknown[];
  totals?: [number, number, number, number?];
}): void {
  hoisted.tgFindMany.mockResolvedValue(rows.telegram ?? []);
  hoisted.postFindMany.mockResolvedValue(rows.post ?? []);
  hoisted.repoFindMany.mockResolvedValue(rows.repo ?? []);
  hoisted.pricingFindMany.mockResolvedValue([]);
  hoisted.tierFindMany.mockResolvedValue([]);
  const [t = 0, p = 0, r = 0, pr = 0] = rows.totals ?? [];
  hoisted.tgCount.mockResolvedValue(t);
  hoisted.postCount.mockResolvedValue(p);
  hoisted.repoCount.mockResolvedValue(r);
  hoisted.pricingCount.mockResolvedValue(pr);
  hoisted.postBodies.mockResolvedValue([]);
  hoisted.repoBodies.mockResolvedValue([]);
  // 语义层默认降级:查询向量化 null → 向量榜不触
  hoisted.embedQuery.mockResolvedValue(null);
  hoisted.topVec.mockResolvedValue([]);
}

describe("buildTermOr", () => {
  it("词项 × 字段展平 OR 数组(contains insensitive)", () => {
    expect(buildTermOr(["mcp"], ["title", "excerpt"])).toEqual([
      { title: { contains: "mcp", mode: "insensitive" } },
      { excerpt: { contains: "mcp", mode: "insensitive" } },
    ]);
  });

  it("空词项 → [](调用方短路,防御永假)", () => {
    expect(buildTermOr([], ["title"])).toEqual([]);
  });
});

describe("searchAll", () => {
  it("空词项短路:不触库返回空结果", async () => {
    reset({});
    const r = await searchAll("!!!");
    expect(r.total).toBe(0);
    expect(r.terms).toEqual([]);
    expect(hoisted.tgFindMany).not.toHaveBeenCalled();
  });

  it("三域 where 口径与逐词 OR(可见性/AI 终态/PUBLISHED/display);降级不触向量榜", async () => {
    reset({ totals: [3, 2, 1] });
    const r = await searchAll("MCP 实战");
    expect(hoisted.tgFindMany.mock.calls[0]![0]!.where).toMatchObject({
      status: "visible",
      aiStatus: { in: ["done", "missing_transcript"] },
    });
    expect(hoisted.postFindMany.mock.calls[0]![0]!.where).toMatchObject({
      status: "published",
      publishedAt: { not: null },
    });
    expect(hoisted.repoFindMany.mock.calls[0]![0]!.where).toMatchObject({ display: true });
    // 逐词 × 5 字段(title/summary/aiSummary/aiTopic/aiNote)= 10 个 OR 分支
    expect(hoisted.tgFindMany.mock.calls[0]![0]!.where.OR).toHaveLength(10);
    expect(r.total).toBe(6);
    // 查询向量化 null(未绑定/失败)→ 向量榜与语义补取零调用
    expect(hoisted.embedQuery).toHaveBeenCalledWith("MCP 实战");
    expect(hoisted.topVec).not.toHaveBeenCalled();
  });

  it("mediaType 形态过滤下推到 telegram where(缺省不过滤;语义补取同口径)", async () => {
    reset({ totals: [1, 0, 0] });
    hoisted.tgFindMany.mockClear();
    await searchAll("MCP", { mediaType: "video" });
    expect(hoisted.tgFindMany.mock.calls[0]![0]!.where).toMatchObject({
      status: "visible",
      mediaType: "video",
    });
    // 缺省 all → 不下推形态
    reset({ totals: [1, 0, 0] });
    hoisted.tgFindMany.mockClear();
    await searchAll("MCP");
    expect(hoisted.tgFindMany.mock.calls[0]![0]!.where.mediaType).toBeUndefined();
  });

  it("候选 take 上限与组展示限量(telegram 6 / post 4 / repo 4)", async () => {
    const tgRow = (i: number) => ({
      id: BigInt(i),
      title: `mcp ${i}`,
      summary: "",
      url: `https://example.com/${i}`,
      publishedAt: new Date(2026, 0, 1 + i),
      createdAt: new Date(2026, 0, 1 + i),
      mediaType: "text",
      videoPlatform: null,
      videoBlogger: null,
      videoCoverUrl: null,
      videoDuration: null,
      videoEngagement: null,
      aiTopic: null,
      aiSummary: null,
      aiKeywords: [],
      source: { name: "源", type: "rss" },
    });
    reset({
      telegram: Array.from({ length: 9 }, (_, i) => tgRow(i)),
      totals: [9, 0, 0],
    });
    const r = await searchAll("mcp");
    expect(hoisted.tgFindMany.mock.calls[0]![0]!.take).toBe(50);
    expect(r.groups.telegram.items).toHaveLength(6);
    expect(r.groups.telegram.total).toBe(9);
    // score 同分(单词全命中)按 dateIso desc:最新在前
    expect(r.groups.telegram.items[0]!.id).toBe("8");
  });

  it("JS 计分重排:title 权重高于新近度", async () => {
    reset({
      telegram: [
        {
          id: BigInt(1),
          title: "无关",
          summary: "mcp 出现在摘要",
          url: "https://e/1",
          publishedAt: new Date(2026, 5, 2),
          createdAt: new Date(2026, 5, 2),
          mediaType: "text",
          videoPlatform: null,
          videoBlogger: null,
          videoCoverUrl: null,
          videoDuration: null,
          videoEngagement: null,
          aiTopic: null,
          aiSummary: null,
          aiKeywords: [],
          source: { name: "s", type: "rss" },
        },
        {
          id: BigInt(2),
          title: "mcp 指南",
          summary: "其他",
          url: "https://e/2",
          publishedAt: new Date(2026, 5, 1),
          createdAt: new Date(2026, 5, 1),
          mediaType: "text",
          videoPlatform: null,
          videoBlogger: null,
          videoCoverUrl: null,
          videoDuration: null,
          videoEngagement: null,
          aiTopic: null,
          aiSummary: null,
          aiKeywords: [],
          source: { name: "s", type: "rss" },
        },
      ],
      totals: [2, 0, 0],
    });
    const r = await searchAll("mcp");
    expect(r.groups.telegram.items.map((h) => h.id)).toEqual(["2", "1"]);
  });

  it("混合检索:纯语义 id 同可见性补取,semanticOnly 标 + total 并入", async () => {
    const tgRow = (i: number) => ({
      id: BigInt(i),
      title: i <= 2 ? `mcp ${i}` : `语义命中 ${i}`, // 语义行词项零命中
      summary: "",
      url: `https://example.com/${i}`,
      publishedAt: new Date(2026, 0, 1 + i),
      createdAt: new Date(2026, 0, 1 + i),
      mediaType: "text",
      videoPlatform: null,
      videoBlogger: null,
      videoCoverUrl: null,
      videoDuration: null,
      videoEngagement: null,
      aiTopic: null,
      aiSummary: null,
      aiKeywords: [],
      source: { name: "源", type: "rss" },
    });
    hoisted.embedQuery.mockResolvedValue(Array.from({ length: 1024 }, () => 0.1));
    hoisted.tgFindMany
      .mockResolvedValueOnce([tgRow(1), tgRow(2)]) // 词项候选
      .mockResolvedValueOnce([tgRow(3), tgRow(4)]); // 语义补取(id5 已下架缺位)
    hoisted.topVec.mockImplementation((t: string) =>
      t === "telegram"
        ? [
            { entityId: BigInt(1), distance: 0.05 },
            { entityId: BigInt(3), distance: 0.2 },
            { entityId: BigInt(4), distance: 0.3 },
            { entityId: BigInt(5), distance: 0.4 },
          ]
        : [],
    );
    hoisted.tgCount.mockResolvedValue(2);
    const r = await searchAll("mcp");

    // 补取只带可见性条件(无 OR),按 id 全取不截断
    const semCall = hoisted.tgFindMany.mock.calls[1]![0]!;
    expect(semCall.where).toMatchObject({
      status: "visible",
      id: { in: [BigInt(3), BigInt(4), BigInt(5)] },
    });
    expect(semCall.where.OR).toBeUndefined();
    expect(semCall.take).toBeUndefined();

    const items = r.groups.telegram.items;
    // id1 双榜稳居首;id2 词法证据 tiebreak 压过同分纯语义;语义条按距升序随后
    expect(items.map((h) => h.id)).toEqual(["1", "2", "3", "4"]);
    expect(items[0]!.semanticOnly).toBeUndefined();
    expect(items[0]!.hitPct).toBe(100);
    expect(items.slice(2).map((h) => h.semanticOnly)).toEqual([true, true]);
    expect(items[2]!.hitPct).toBe(0);
    // 组头 total = 词项命中 2 + 语义补召可见 2(id5 下架缺位不计)
    expect(r.groups.telegram.total).toBe(4);
    expect(r.total).toBe(4);
  });

  it("牌价域:字段 label(免费额度)命中退化为字段有值,不靠同义词表;口径摘要走 facts", async () => {
    reset({ totals: [0, 0, 0, 1] });
    hoisted.pricingFindMany
      .mockResolvedValueOnce([{ vendor: "DeepSeek", modelKey: "deepseek-v3" }]) // 候选键
      .mockResolvedValueOnce([pricingPrismaRow()]); // listPublicModelRows 公开映射
    const r = await searchAll("免费额度 福利 2026-12-24");

    const where = hoisted.pricingFindMany.mock.calls[0]![0]!.where;
    expect(where.status).toBe("enabled");
    expect(where.OR).toContainEqual({ freeTier: { not: null } });
    expect(where.OR).toContainEqual({
      model: { displayName: { contains: "免费额度", mode: "insensitive" } },
    });

    const items = r.groups.pricing.items;
    expect(items).toHaveLength(1);
    expect(items[0]!.domain).toBe("pricing");
    expect(items[0]!.id).toBe("1");
    expect(items[0]!.title).toBe("DeepSeek V3");
    expect(items[0]!.href).toBe("/pricing/model/deepseek-v3/");
    expect(items[0]!.snippet).toContain("免费额度");
    expect(items[0]!.snippet).toContain("输入价");
    expect(r.groups.pricing.total).toBe(1);
  });

  it("牌价语义层:向量榜按 model_pricing.id 同公开口径补取,semanticOnly 标 + total 并入", async () => {
    reset({ totals: [0, 0, 0, 0] });
    hoisted.embedQuery.mockResolvedValue(Array.from({ length: 1024 }, () => 0.1));
    hoisted.topVec.mockImplementation((t: string) =>
      t === "pricing" ? [{ entityId: BigInt(1), distance: 0.2 }] : [],
    );
    hoisted.pricingFindMany
      .mockResolvedValueOnce([]) // 词项候选空(「福利」无字面交集)
      .mockResolvedValueOnce([pricingPrismaRow()]); // 语义补取走公开映射
    const r = await searchAll("福利");

    expect(hoisted.topVec).toHaveBeenCalledWith("pricing", expect.any(Array), expect.any(Number));
    const items = r.groups.pricing.items;
    expect(items.map((h) => h.id)).toEqual(["1"]);
    expect(items[0]!.semanticOnly).toBe(true);
    expect(r.groups.pricing.total).toBe(1);
  });
});

describe("注册表不变量", () => {
  it("声明 semantic 的检索源都有对应 embedding 入库源;entityType 唯一", () => {
    const embedTypes = EMBED_SOURCES.map((s) => s.entityType);
    expect(new Set(embedTypes).size).toBe(embedTypes.length);
    for (const src of SEARCH_SOURCES) {
      if (src.semanticEntityType !== null) expect(embedTypes).toContain(src.semanticEntityType);
    }
    expect(embedTypes).toContain("pricing");
  });
});

describe("fuseDomain(融合编排,依赖注入)", () => {
  interface Row {
    key: string;
    id: string;
    dateIso: string;
    title: string;
  }
  const row = (key: string, id: string, dateIso: string): Row => ({
    key,
    id,
    dateIso,
    title: "mcp",
  });
  const fieldOf = (r: Row) => ({ title: r.title, id: r.id, dateIso: r.dateIso });
  const toHit = (r: Row & { hitPct: number }) => ({ id: r.id, key: r.key, hitPct: r.hitPct });

  it("降级(vectorTop=null):纯词项序与单榜一致,语义补取零调用", async () => {
    const { items, extraTotal } = await fuseDomain({
      keywordRows: [row("a", "1", "2026-01-01T00:00:00Z"), row("b", "2", "2026-02-01T00:00:00Z")],
      vectorTop: null,
      terms: ["mcp"],
      limit: 1,
      fieldOf,
      toHit,
      fetchSemanticRows: async () => {
        throw new Error("降级时不应补取");
      },
    });
    expect(items.map((h) => h.key)).toEqual(["b"]); // 同分 date 新者在前
    expect(extraTotal).toBe(0);
  });

  it("向量榜剔除词项命中后按序补取,semanticOnly 只标纯语义条", async () => {
    const { items } = await fuseDomain({
      keywordRows: [row("kw", "1", "2026-01-01T00:00:00Z")],
      vectorTop: [
        { entityId: BigInt(1), distance: 0.1 },
        { entityId: BigInt(2), distance: 0.2 },
      ],
      terms: ["mcp"],
      limit: 5,
      fieldOf,
      toHit,
      fetchSemanticRows: async (ids) => {
        expect(ids).toEqual([BigInt(2)]);
        return [row("sem", "2", "2026-01-01T00:00:00Z")];
      },
    });
    expect(items.map((h) => h.key)).toEqual(["kw", "sem"]); // 双榜 > 单榜词项
    expect((items[1] as { semanticOnly?: boolean }).semanticOnly).toBe(true);
    expect((items[0] as { semanticOnly?: boolean }).semanticOnly).toBeUndefined();
  });
});

describe("loadCitationBodies", () => {
  it("按 picks 分域补取,首段优先回落 excerpt/description,截 300 字", async () => {
    reset({});
    // 引用补取与检索共用 findMany 桩(不同 where 形态,取调用参数断言)
    hoisted.postFindMany.mockResolvedValue([
      {
        id: BigInt(156),
        excerpt: "摘要兜底",
        contentMd: "---\ntitle: x\n---\n\n# 标题\n\n正文首段,值得引用的内容。\n\n第二段。",
      },
    ]);
    hoisted.repoFindMany.mockResolvedValue([
      { id: 7, description: "仓库描述", readmeMd: "# Repo\n\nreadme 首段 " + "长".repeat(400) },
    ]);
    const map = await loadCitationBodies([
      { domain: "post", id: "156" },
      { domain: "repo", id: "7" },
      { domain: "telegram", id: "9" },
    ] as never);
    expect(map.get("post:156")).toBe("正文首段,值得引用的内容。");
    const repo = map.get("repo:7")!;
    expect(repo.startsWith("readme 首段")).toBe(true);
    expect(repo.length).toBeLessThanOrEqual(300);
    expect(hoisted.postFindMany.mock.calls.at(-1)![0]!.where.id).toEqual({ in: [BigInt(156)] });
    expect(hoisted.repoFindMany.mock.calls.at(-1)![0]!.where.id).toEqual({ in: [7] });
  });

  it("空 picks 不查库", async () => {
    reset({});
    await loadCitationBodies([]);
    expect(hoisted.postFindMany).not.toHaveBeenCalled();
    expect(hoisted.repoFindMany).not.toHaveBeenCalled();
  });
});
