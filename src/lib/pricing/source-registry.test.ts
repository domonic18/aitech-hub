/**
 * 牌价渠道注册表单测(M56 批B;2026-10-29 渠道统一并入 crawl_source 后重构):
 * 渠道种子幂等(crawl_source 只补缺不改值,周期默认周级)/ 单渠道爬取
 * (config.pricingKey 路由解析器,按 target 落库,失败打待复核标再抛错,
 * crawlSource 通用 catch 记健康度)。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const csUpsert = vi.fn();
const csUpdateMany = vi.fn();
const findModels = vi.fn();
const createModel = vi.fn();
const updateModel = vi.fn();
const findPlans = vi.fn();
const createPlan = vi.fn();
const updatePlan = vi.fn();

vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
      fn({
        modelPricingTier: {
          deleteMany: vi.fn(),
          createMany: vi.fn(async () => ({ count: 0 })),
        },
      }),
    crawlSource: {
      upsert: (...a: unknown[]) => csUpsert(...a),
      updateMany: (...a: unknown[]) => csUpdateMany(...a),
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    modelPricing: {
      findMany: (...a: unknown[]) => findModels(...a),
      create: (...a: unknown[]) => createModel(...a),
      update: (...a: unknown[]) => updateModel(...a),
    },
    // M74 归一层:厂商/模型 get-or-create(单测固定命中既有行)
    modelPricingProvider: {
      findUnique: vi.fn(async () => ({ id: BigInt(1), key: "deepseek", name: "x" })),
      create: vi.fn(),
    },
    modelPricingModel: {
      findFirst: vi.fn(async () => ({ id: BigInt(2), modelKey: "m", matchKey: "m" })),
      create: vi.fn(),
    },
    modelPricingTier: {
      findMany: vi.fn(async () => []),
    },
    codingPlan: {
      findMany: (...a: unknown[]) => findPlans(...a),
      create: (...a: unknown[]) => createPlan(...a),
      update: (...a: unknown[]) => updatePlan(...a),
    },
    // 快照档案(源码解析前落盘):单测不落盘,只验不阻断主流程
    crawlSnapshot: {
      create: vi.fn(async () => ({ id: BigInt(1) })),
      findMany: vi.fn(async () => []),
      updateMany: vi.fn(async () => ({ count: 0 })),
      delete: vi.fn(async () => ({})),
    },
  },
}));

// 快照存储:单测用 no-op(真实现落 workspace/snapshots 或 COS)
vi.mock("../collect/snapshot-store", () => ({
  snapshotStore: {
    put: vi.fn(async () => undefined),
    get: vi.fn(async () => null),
    delete: vi.fn(async () => undefined),
  },
  isCosSnapshotConfigured: () => false,
}));

// 退避(5s)在 fetch-with-retry 自己的单测覆盖;这里直通 fetch,免得测试真睡
vi.mock("@/lib/net/fetch-with-retry", () => ({
  fetchWithRetry: (url: string, init?: RequestInit) => fetch(url, init),
}));

import { buildPricingSourceResolver } from "./source-resolve";
import { SOURCE_DEFS, runPricingSourceCrawl, syncPricingChannels } from "./source-registry";

const NOW = new Date("2026-10-29T00:00:00Z");
const DS_URL = "https://api-docs.deepseek.com/zh-cn/quick_start/pricing";

const DEEPSEEK_HTML = `<table><tr><td>百万tokens输入 （缓存命中） 空闲时段 0.02元 0.15元 高峰时段 0.04元 0.30元 百万tokens输入 （缓存未命中） 空闲时段 1元 4.5元 高峰时段 2元 9.0元 百万tokens输出 空闲时段 4元 13.5元 高峰时段 8元 27.0元</td></tr></table>`;

beforeEach(() => {
  vi.clearAllMocks();
  csUpsert.mockResolvedValue({ id: 1 });
  csUpdateMany.mockResolvedValue({ count: 0 });
  findModels.mockResolvedValue([]);
  findPlans.mockResolvedValue([]);
  createModel.mockResolvedValue({ id: BigInt(1) });
  createPlan.mockResolvedValue({ id: BigInt(2) });
});

describe("SOURCE_DEFS 注册表不变量(#358 通用防线)", () => {
  it("key 唯一(provenance 主键;撞 key 会让 source_key 无法区分源)", () => {
    const keys = SOURCE_DEFS.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("每个源都声明 providerKey,且按自身 key provenance 解析必回到自己", () => {
    const resolve = buildPricingSourceResolver(SOURCE_DEFS);
    for (const d of SOURCE_DEFS) {
      expect(d.providerKey).not.toBe("");
      const hit = resolve({
        vendor: d.vendor,
        target: d.target,
        providerKey: d.providerKey,
        sourceKey: d.key,
      });
      expect(hit?.key).toBe(d.key);
    }
  });
});

describe("syncPricingChannels", () => {
  it("按注册表逐个 upsert 进 crawl_source:pricing 类型/周级周期/config 带 key;只补缺不改值", async () => {
    const n = await syncPricingChannels();
    expect(n).toBe(SOURCE_DEFS.length);
    expect(csUpsert).toHaveBeenCalledTimes(SOURCE_DEFS.length);
    const first = csUpsert.mock.calls[0]![0] as {
      where: { name: string };
      update: Record<string, unknown>;
      create: {
        name: string;
        type: string;
        url: string;
        crawlIntervalMin: number;
        config: { pricingKey: string };
        enabled: boolean;
      };
    };
    expect(first.where.name).toBe(`pricing:${SOURCE_DEFS[0]!.key}`);
    expect(Object.keys(first.update)).toHaveLength(0); // url/启停/周期归后台
    expect(first.create.type).toBe("pricing");
    // M74 批B:模型面日级(按量价常调价)/ 套餐面周级(套餐价稳定)
    const intervalOf = (key: string): number => {
      const call = csUpsert.mock.calls.find(
        (c) => (c[0] as { where: { name: string } }).where.name === `pricing:${key}`,
      )!;
      return (call[0] as { create: { crawlIntervalMin: number } }).create.crawlIntervalMin;
    };
    expect(intervalOf("deepseek")).toBe(1_440);
    expect(intervalOf("kimi-membership")).toBe(10_080);
    expect(first.create.config).toEqual({ pricingKey: SOURCE_DEFS[0]!.key });
    // 退役默认 URL 迁移:只改仍是旧默认值的行(后台改过的不动),故按 url 等值圈定
    // 第二枪=撤除渠道收尾:注册表无此 key 的 pricing 行停用(否则每次调度必抛无解析器)
    expect(csUpdateMany.mock.calls.map((c) => c[0])).toEqual([
      {
        where: { type: "pricing", url: "https://www.minimax.io/m-plan" },
        data: { url: "https://www.minimax.cn/m-plan" },
      },
      {
        // 百炼 Token Plan 概览页 2026-11 改版,存量行迁到个人版子页
        where: {
          type: "pricing",
          url: "https://help.aliyun.com/zh/model-studio/token-plan-overview",
        },
        data: { url: "https://help.aliyun.com/zh/model-studio/token-plan-personal-overview" },
      },
      {
        // 腾讯混元原刊例价文档 2026-12-22 改为 TokenHub 计费说明,存量行迁到 TokenHub 价格页
        where: {
          type: "pricing",
          url: "https://cloud.tencent.com/document/product/1729/97731",
        },
        data: { url: "https://cloud.tencent.com/document/product/1823/130055" },
      },
      {
        where: {
          type: "pricing",
          enabled: true,
          NOT: { name: { in: SOURCE_DEFS.map((d) => `pricing:${d.key}`) } },
        },
        data: { enabled: false },
      },
    ]);
  });
});

describe("runPricingSourceCrawl", () => {
  it("config.pricingKey 路由解析器:取数+解析+按 target 落库", async () => {
    const orig = globalThis.fetch;
    globalThis.fetch = (async () => new Response(DEEPSEEK_HTML, { status: 200 })) as typeof fetch;
    try {
      const r = await runPricingSourceCrawl(
        { id: 42, url: DS_URL, config: { pricingKey: "deepseek" } },
        NOW,
      );
      expect(r).toEqual({ ok: true, fetched: 2 });
      expect(createModel).toHaveBeenCalledTimes(2);
      const created = createModel.mock.calls[0]![0] as {
        data: { sourceUrl: string; sourceKey: string; status: string };
      };
      expect(created.data.sourceUrl).toBe(DS_URL); // URL 来自 crawl_source 行(后台可调)
      // #358 provenance:落库时写入源 key(行↔源解析不再靠读侧推断)
      expect(created.data.sourceKey).toBe("deepseek");
      expect(created.data.status).toBe("pending");
    } finally {
      globalThis.fetch = orig;
    }
  });

  it("失败:该源旧数据先打待复核标再抛错(crawlSource catch 记健康度)", async () => {
    const orig = globalThis.fetch;
    globalThis.fetch = (async () => new Response("busy", { status: 503 })) as typeof fetch;
    try {
      findModels.mockResolvedValue([{ id: BigInt(9), note: null }]);
      updateModel.mockResolvedValue({ id: BigInt(9) });
      await expect(
        runPricingSourceCrawl({ id: 42, url: DS_URL, config: { pricingKey: "deepseek" } }, NOW),
      ).rejects.toThrow(/http 503[\s\S]*已标待复核 1 行/);
      expect((updateModel.mock.calls[0]![0] as { data: { note: string } }).data.note).toBe(
        "【待复核 2026-10-29 爬取失败】",
      );
    } finally {
      globalThis.fetch = orig;
    }
  });

  it("config 无 key / key 未注册:抛错指认(可见故障)", async () => {
    await expect(runPricingSourceCrawl({ id: 42, url: DS_URL, config: {} }, NOW)).rejects.toThrow(
      "无注册解析器",
    );
    await expect(
      runPricingSourceCrawl({ id: 42, url: DS_URL, config: { pricingKey: "nope" } }, NOW),
    ).rejects.toThrow("无注册解析器");
  });
});
