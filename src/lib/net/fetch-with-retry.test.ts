/**
 * fetch-with-retry 单测:只重试网络瞬态、解析类不重试、重试亦失败照常上抛、
 * 5xx 按状态重试且末次原样交调用方、每次尝试新建超时 signal。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { ParseDriftError } from "../collect/crawl-errors";
import { fetchWithRetry, withRetry } from "./fetch-with-retry";

function undiciFailed(code = "ECONNRESET"): TypeError {
  return new TypeError("fetch failed", {
    cause: Object.assign(new Error("socket hang up"), { code }),
  });
}

function response(status: number): Response {
  return new Response(status === 204 ? null : "ok", { status });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("withRetry", () => {
  it("瞬态失败一次 → 退避后重试成功;调用方拿到成功结果", async () => {
    const run = vi
      .fn<(n: number) => Promise<string>>()
      .mockRejectedValueOnce(undiciFailed())
      .mockResolvedValueOnce("ok");
    await expect(withRetry(run, { backoffMs: 0 })).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenNthCalledWith(1, 1);
    expect(run).toHaveBeenNthCalledWith(2, 2);
  });

  it("解析类失败不重试(#346 教训:页面改版重试无意义)", async () => {
    const run = vi
      .fn<(attempt: number) => Promise<string>>()
      .mockRejectedValue(new ParseDriftError("列表解析 0 条"));
    await expect(withRetry(run, { backoffMs: 0 })).rejects.toThrow("列表解析 0 条");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("重试亦失败 → 照常上抛(真故障升级路径不变),共 2 次", async () => {
    const run = vi
      .fn<(attempt: number) => Promise<string>>()
      .mockRejectedValue(undiciFailed("UND_ERR_CONNECT_TIMEOUT"));
    await expect(withRetry(run, { backoffMs: 0 })).rejects.toThrow("fetch failed");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("retries:0 关闭重试;自定义 shouldRetry 决定什么值得再来", async () => {
    const once = vi.fn<(attempt: number) => Promise<string>>().mockRejectedValue(undiciFailed());
    await expect(withRetry(once, { retries: 0, backoffMs: 0 })).rejects.toThrow("fetch failed");
    expect(once).toHaveBeenCalledTimes(1);

    const custom = vi
      .fn<(n: number) => Promise<string>>()
      .mockRejectedValueOnce(new Error("renderer busy"))
      .mockResolvedValueOnce("ok");
    await expect(
      withRetry(custom, {
        backoffMs: 0,
        shouldRetry: (e) => e instanceof Error && e.message === "renderer busy",
      }),
    ).resolves.toBe("ok");
    expect(custom).toHaveBeenCalledTimes(2);
  });
});

describe("fetchWithRetry", () => {
  it("网络瞬态 → 重试一次拿到响应", async () => {
    const f = vi
      .fn()
      .mockRejectedValueOnce(undiciFailed("ECONNRESET"))
      .mockResolvedValueOnce(response(200));
    vi.stubGlobal("fetch", f);
    const res = await fetchWithRetry("https://example.com/feed", {}, { backoffMs: 0 });
    expect(res.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("5xx 按状态重试;末次仍 5xx 原样返回交调用方判", async () => {
    const f = vi.fn().mockResolvedValueOnce(response(503)).mockResolvedValueOnce(response(502));
    vi.stubGlobal("fetch", f);
    const res = await fetchWithRetry("https://example.com/feed", {}, { backoffMs: 0 });
    expect(res.status).toBe(502);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("5xx 一次后恢复 200;429 不在默认重试档(交调用方 RateLimitedError 语义)", async () => {
    const f = vi.fn().mockResolvedValueOnce(response(503)).mockResolvedValueOnce(response(200));
    vi.stubGlobal("fetch", f);
    expect((await fetchWithRetry("https://example.com/feed", {}, { backoffMs: 0 })).status).toBe(
      200,
    );

    const r429 = vi.fn().mockResolvedValue(response(429));
    vi.stubGlobal("fetch", r429);
    expect((await fetchWithRetry("https://example.com/feed", {}, { backoffMs: 0 })).status).toBe(
      429,
    );
    expect(r429).toHaveBeenCalledTimes(1);
  });

  it("timeoutMs:每次尝试新建 signal(复用已中止的 signal 重试必秒败)", async () => {
    const f = vi.fn().mockRejectedValueOnce(undiciFailed()).mockResolvedValueOnce(response(200));
    vi.stubGlobal("fetch", f);
    await fetchWithRetry("https://example.com/feed", {}, { backoffMs: 0, timeoutMs: 10_000 });
    const s1 = f.mock.calls[0]?.[1]?.signal as AbortSignal;
    const s2 = f.mock.calls[1]?.[1]?.signal as AbortSignal;
    expect(s1).not.toBe(s2);
    expect(s1.aborted).toBe(false);
    expect(s2.aborted).toBe(false);
  });

  it("非瞬态(4xx 文案类)不重试", async () => {
    const f = vi.fn().mockRejectedValue(new Error("boom"));
    vi.stubGlobal("fetch", f);
    await expect(fetchWithRetry("https://example.com/feed", {}, { backoffMs: 0 })).rejects.toThrow(
      "boom",
    );
    expect(f).toHaveBeenCalledTimes(1);
  });
});
