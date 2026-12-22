/**
 * crawl-errors 单测:类型化错误直判、cause 链穿透(编排层重抛不丢类)、
 * 存量裸 Error 按人话兜底、HTTP 状态分三档、超时按名。
 */
import { describe, expect, it } from "vitest";

import { RateLimitedError } from "@/lib/telegram/adapters/rss";

import {
  CRAWL_ERROR_CLASS_LABEL,
  CrawlHttpError,
  ParseDriftError,
  classifyCrawlError,
  isTransientCrawlError,
  labelCrawlError,
  summarizePageFailures,
} from "./crawl-errors";

function undiciFailed(code: string): TypeError {
  return new TypeError("fetch failed", {
    cause: Object.assign(new Error("connect failed"), { code }),
  });
}

describe("classifyCrawlError", () => {
  it("undici 瞬态错误码 → transient-network(含 ENOTFOUND:容器 DNS 抖动常见,重试一次便宜)", () => {
    for (const code of ["ECONNRESET", "UND_ERR_CONNECT_TIMEOUT", "EAI_AGAIN", "ENOTFOUND"]) {
      expect(classifyCrawlError(undiciFailed(code))).toBe("transient-network");
    }
    expect(isTransientCrawlError(undiciFailed("ECONNRESET"))).toBe(true);
  });

  it("TLS/证书类错误 → http-permanent(重试无意义)", () => {
    expect(classifyCrawlError(undiciFailed("EPROTO"))).toBe("http-permanent");
    expect(classifyCrawlError(undiciFailed("CERT_HAS_EXPIRED"))).toBe("http-permanent");
    expect(isTransientCrawlError(undiciFailed("EPROTO"))).toBe(false);
  });

  it("编排层重抛带 cause → 类型不丢(牌价 run 抛 ParseDriftError 外面包一层 Error)", () => {
    const wrapped = new Error("词元所模型枚举为空;已标待复核 101 行", {
      cause: new ParseDriftError("词元所模型枚举为空(供应方页全失败?)"),
    });
    expect(classifyCrawlError(wrapped)).toBe("parse-drift");
    const http = new Error("[渠道 x #1] http 503", { cause: new CrawlHttpError(503) });
    expect(classifyCrawlError(http)).toBe("transient-network");
  });

  it("超时 DOMException 按名识别;AbortSignal.timeout 者同款", () => {
    const t = new Error("The operation was aborted due to timeout");
    t.name = "TimeoutError";
    expect(classifyCrawlError(t)).toBe("transient-network");
    const a = new Error("This operation was aborted");
    a.name = "AbortError";
    expect(classifyCrawlError(a)).toBe("transient-network");
  });

  it("HTTP 状态三档:429 限频 / 5xx 瞬态 / 4xx 站点拒绝", () => {
    expect(classifyCrawlError(new CrawlHttpError(429))).toBe("rate-limited");
    expect(classifyCrawlError(new CrawlHttpError(503, "snapshot http 503"))).toBe(
      "transient-network",
    );
    expect(classifyCrawlError(new CrawlHttpError(403))).toBe("http-permanent");
    expect(classifyCrawlError(new RateLimitedError())).toBe("rate-limited");
  });

  it("存量裸 Error 按人话兜底:改版类 → parse-drift,HTTP 文案 → 按码,超时 → 瞬态", () => {
    expect(
      classifyCrawlError(new Error("Kimi 官方博客 列表解析 0 条(疑似页面改版,快照可回溯)")),
    ).toBe("parse-drift");
    expect(classifyCrawlError(new Error("deepseek 矩阵结构未匹配(页面可能改版)"))).toBe(
      "parse-drift",
    );
    expect(classifyCrawlError(new Error("vendor feed HTTP 502"))).toBe("transient-network");
    expect(classifyCrawlError(new Error("http 404"))).toBe("http-permanent");
    expect(classifyCrawlError(new Error("snapshot 调用超时(75000ms)"))).toBe("transient-network");
  });

  it("认不出 → internal;非 Error 值同", () => {
    expect(classifyCrawlError(new Error("boom"))).toBe("internal");
    expect(classifyCrawlError("boom")).toBe("internal");
    expect(classifyCrawlError(null)).toBe("internal");
  });

  it("解析类永不重试:parse-drift 不是瞬态(#346 教训)", () => {
    expect(isTransientCrawlError(new ParseDriftError("结构未匹配"))).toBe(false);
    expect(isTransientCrawlError(new Error("moonshot 行结构未匹配(页面可能改版)"))).toBe(false);
  });
});

describe("labelCrawlError", () => {
  it("加中文分类前缀,健康快照 lastError 一眼可判", () => {
    expect(labelCrawlError(undiciFailed("ECONNRESET"), "fetch failed:连接被对端重置")).toBe(
      `[${CRAWL_ERROR_CLASS_LABEL["transient-network"]}] fetch failed:连接被对端重置`,
    );
    expect(labelCrawlError(new ParseDriftError("x"), "列表解析 0 条")).toBe(
      `[${CRAWL_ERROR_CLASS_LABEL["parse-drift"]}] 列表解析 0 条`,
    );
  });

  it("标签回判:只传字符串的边界(crawlModelSource.error)流转后分类不丢", () => {
    expect(classifyCrawlError(new Error("[网络瞬态] fetch failed"))).toBe("transient-network");
    expect(classifyCrawlError(new Error("[疑似改版] moonshot 行结构未匹配"))).toBe("parse-drift");
    expect(classifyCrawlError(new Error("[站点拒绝] http 404"))).toBe("http-permanent");
    // 标签与 HTTP 文案并存时以标签为准(标签是分类器的结论,文案只是原始根因)
    expect(classifyCrawlError(new Error("[内部错误] http 404"))).toBe("internal");
    expect(isTransientCrawlError(new Error(labelCrawlError(undiciFailed("ECONNRESET"), "x")))).toBe(
      true,
    );
  });
});

describe("summarizePageFailures", () => {
  it("全瞬态(#360 整批被挡/超时):保留瞬态类,文案带逐类计数", () => {
    const failures = Array.from({ length: 25 }, () => undiciFailed("UND_ERR_CONNECT_TIMEOUT"));
    const err = summarizePageFailures("词元所供应方页", 25, failures);
    expect(err).not.toBeInstanceOf(ParseDriftError);
    expect(classifyCrawlError(err)).toBe("transient-network");
    expect(err.message).toContain("词元所供应方页全部失败(25 页:网络瞬态×25)");
  });

  it("一页都没抛错但全解析 0 条 → ParseDriftError,文案明说 0 条", () => {
    const err = summarizePageFailures("词元所供应方页", 25, []);
    expect(err).toBeInstanceOf(ParseDriftError);
    expect(err.message).toBe("词元所供应方页全部解析 0 条(25 页,疑似改版)");
  });

  it("同类站点拒绝(cause 链保留);混合类(瞬态+解析 0)判疑似改版并如实计数", () => {
    const denied = summarizePageFailures("词元所供应方页", 2, [
      new CrawlHttpError(403),
      new CrawlHttpError(403),
    ]);
    expect(classifyCrawlError(denied)).toBe("http-permanent");
    expect(denied.message).toContain("站点拒绝×2");

    const mixed = summarizePageFailures("词元所供应方页", 25, [undiciFailed("ECONNRESET")]);
    expect(mixed).toBeInstanceOf(ParseDriftError);
    expect(mixed.message).toBe("词元所供应方页全部失败(25 页:网络瞬态×1、解析 0 条×24)");
  });
});
