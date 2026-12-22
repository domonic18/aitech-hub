/** 厂商注册表 ↔ 洞察源注册表一致性单测(M58 批②):单一真相源不许漂。
 * 2026-12-22 增:发现链形状约束 + discoverVendorItems 的兜底/全瞬态/改版/限频四条路径。 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { ParseDriftError, classifyCrawlError } from "../../collect/crawl-errors";
import { RateLimitedError } from "../../telegram/adapters/rss";
import { INSIGHT_SOURCE_MEDIUM, SOURCE_REGISTRY } from "../source-registry";

import {
  VENDOR_DEFS,
  VENDOR_MAX_ITEMS,
  discoverVendorItems,
  resolveVendorDef,
  type VendorDef,
} from "./registry";
import { parseArticleLinks, parseVendorFeed } from "./parse";

// 重试退避(5s)在 fetch-with-retry 自己的单测里覆盖;这里直通 fetch,免得测试睡 15s
vi.mock("@/lib/net/fetch-with-retry", () => ({
  fetchWithRetry: (url: string, init?: RequestInit) => fetch(url, init),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("VENDOR_DEFS", () => {
  it("首批六家厂商且 key 唯一", () => {
    const keys = VENDOR_DEFS.map((d) => d.key);
    expect(keys).toEqual(["openai", "anthropic", "google", "deepseek", "qwen", "kimi"]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("insightSource 均在 SOURCE_REGISTRY 登记、在役、介质 ai-record", () => {
    for (const def of VENDOR_DEFS) {
      const row = SOURCE_REGISTRY[def.insightSource];
      expect(row, def.key).toBeDefined();
      expect(row.enabled, def.key).toBe(true);
      expect(INSIGHT_SOURCE_MEDIUM[def.insightSource]).toBe("ai-record");
    }
  });

  it("config.vendorKey 路由;未注册 key 返回 null;单轮上限 20", () => {
    expect(resolveVendorDef({ vendorKey: "openai" })?.key).toBe("openai");
    expect(resolveVendorDef({ vendorKey: "nope" })).toBeNull();
    expect(resolveVendorDef(null)).toBeNull();
    expect(resolveVendorDef("openai")).toBeNull();
    expect(VENDOR_MAX_ITEMS).toBe(20);
  });

  it("发现链形状:至少 1 条;只有第一条可缺省 url(兜底入口钉代码侧);有列表页的源末位 generic", () => {
    for (const def of VENDOR_DEFS) {
      expect(def.strategies.length, def.key).toBeGreaterThan(0);
      def.strategies.forEach((s, i) => {
        if (i === 0) expect(s.url, def.key).toBeUndefined();
        else expect(s.url ?? def.defaultUrl, def.key).toBeTruthy();
      });
    }
    for (const key of ["anthropic", "kimi"]) {
      const def = VENDOR_DEFS.find((d) => d.key === key);
      expect(def?.strategies.at(-1)?.kind, key).toBe("generic");
    }
  });
});

function undiciFailed(): TypeError {
  return new TypeError("fetch failed", {
    cause: Object.assign(new Error("connect timeout"), { code: "UND_ERR_CONNECT_TIMEOUT" }),
  });
}

const HTML_OK = `<a class="card" href="/news/a">A</a><a href="/news/b">B</a>`;
const HTML_DRIFTED = `<div class="brand-new-card"><a href="/news/a">A</a></div>`;

/** 专用解析器只认旧卡片;sitemap 通道 0 条;generic 不认结构 */
function chainDef(): VendorDef {
  return {
    key: "test",
    label: "测试源",
    vendorName: "test",
    insightSource: "vendor-openai",
    defaultUrl: "https://x.test/news",
    strategies: [
      {
        kind: "html",
        parse: (h) =>
          h.includes('class="card"')
            ? [{ title: "A", url: "https://x.test/news/a", publishedAt: null, summary: "" }]
            : [],
      },
      { kind: "sitemap", url: "https://x.test/sitemap.xml", parse: parseVendorFeed },
      { kind: "generic", parse: (h, b) => parseArticleLinks(h, b, /^\/news\/[a-z0-9-]+$/) },
    ],
  };
}

describe("discoverVendorItems", () => {
  it("首选命中 → strategy 0,不走兜底;只请求首选 URL", async () => {
    const f = vi.fn().mockResolvedValue(new Response(HTML_OK));
    vi.stubGlobal("fetch", f);
    const r = await discoverVendorItems(chainDef(), "https://x.test/news");
    expect(r.strategy).toBe(0);
    expect(r.viaFallback).toBe(false);
    expect(r.items).toHaveLength(1);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("专用解析器改版认不出 → 切通用兜底命中:viaFallback=true,各通道原文都回调(快照留证)", async () => {
    const responses: Record<string, string> = {
      "https://x.test/news": HTML_DRIFTED,
      "https://x.test/sitemap.xml": `<urlset></urlset>`,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => Promise.resolve(new Response(responses[url] ?? ""))),
    );
    const tabs: string[] = [];
    const r = await discoverVendorItems(chainDef(), "https://x.test/news", {
      onRaw: async (tab) => {
        tabs.push(tab);
      },
    });
    expect(r.strategy).toBe(2);
    expect(r.viaFallback).toBe(true);
    expect(r.items.map((i) => i.url)).toEqual(["https://x.test/news/a"]);
    expect(tabs).toEqual(["feed", "sitemap", "generic"]);
  });

  it("全链失败且全是网络瞬态 → 原样上抛瞬态(健康度记「网络瞬态」,不计改版)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(undiciFailed()));
    const p = discoverVendorItems(chainDef(), "https://x.test/news");
    await expect(p).rejects.toThrow("fetch failed");
    const err = await p.catch((e) => e);
    expect(classifyCrawlError(err)).toBe("transient-network");
  });

  it("页面都取到了但全认不出 → ParseDriftError,消息带各通道原因(巡检直接可读)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(`<div>改版了</div>`))),
    );
    const err = await discoverVendorItems(chainDef(), "https://x.test/news").catch((e) => e);
    expect(err).toBeInstanceOf(ParseDriftError);
    expect(err.message).toBe(
      "测试源 全部发现通道失败(html 解析 0 条;sitemap 解析 0 条;generic 解析 0 条)",
    );
  });

  it("429 立即上抛不再试后续通道(限频时继续打是雪上加霜)", async () => {
    const f = vi.fn().mockResolvedValue(new Response("", { status: 429 }));
    vi.stubGlobal("fetch", f);
    await expect(discoverVendorItems(chainDef(), "https://x.test/news")).rejects.toBeInstanceOf(
      RateLimitedError,
    );
    expect(f).toHaveBeenCalledTimes(1);
  });
});
