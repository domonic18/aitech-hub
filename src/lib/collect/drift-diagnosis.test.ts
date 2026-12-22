/**
 * drift-diagnosis 纯函数单测:路径归模式、链接模式 diff(kimi #359 真实剧本:
 * 锚点 /blog/* → /en/blog/*)、表头 diff、体积、无变化分支。
 */
import { describe, expect, it } from "vitest";

import { diffHtml, linkPatterns, pathPattern, tableHeaders } from "./drift-diagnosis";

describe("pathPattern", () => {
  it("含连字符/数字或长段折成 *,短纯字母结构词保留", () => {
    expect(pathPattern("/en/blog/kimi-k3")).toBe("/en/blog/*");
    expect(pathPattern("/blog/k3")).toBe("/blog/*");
    expect(pathPattern("/providers/123")).toBe("/providers/*");
    expect(pathPattern("/blog/page/2")).toBe("/blog/page/*");
    expect(pathPattern("/news/100k-context-windows/")).toBe("/news/*");
    expect(pathPattern("/verylongsegment/x")).toBe("/*/x");
    expect(pathPattern("/news")).toBe("/news");
  });
});

describe("linkPatterns", () => {
  it("同模式聚合计数;页内锚点/mailto 不计;相对与绝对都按 pathname", () => {
    const html = `<a href="/en/blog/a-1">x</a><a href="/en/blog/b-2">y</a><a href="https://www.kimi.com/en/blog/c-3">z</a>
<a href="#top">t</a><a href="mailto:a@b.c">m</a><a href="/about">about</a>`;
    const patterns = linkPatterns(html);
    expect(patterns.get("/en/blog/*")).toBe(3);
    expect(patterns.get("/about")).toBe(1);
    expect(patterns.has("/top")).toBe(false);
  });
});

describe("tableHeaders", () => {
  it("去 tag 压空白;空表头不收", () => {
    expect([...tableHeaders(`<th><span> 输入 </span></th><th>输出</th><th></th>`)]).toEqual([
      "输入",
      "输出",
    ]);
  });
});

// #359 真实剧本(2026-12-16 kimi 改版):锚点整体从 /blog/<slug> 切到 /en/blog/<slug>
const KIMI_BEFORE = `<html><body><a href="/blog/kimi-k3">K3</a><a href="/blog/kimi-k2-6">K2.6</a><a href="/blog/kimi-k2-5">K2.5</a><a href="/about">about</a></body></html>`;
const KIMI_AFTER = `<html><body><a href="/en/blog/kimi-k3">K3</a><a href="/en/blog/kimi-k3">K3 again</a><a href="/en/blog/kimi-k2-6">K2.6</a><a href="/about">about</a></body></html>`;

describe("diffHtml", () => {
  it("kimi 剧本:报出链接模式 +/en/blog/* −/blog/*,带上次成功时间与体积", () => {
    const text = diffHtml(KIMI_BEFORE, KIMI_AFTER, new Date("2026-12-15T08:30:00Z"));
    expect(text).toBe(
      "对比 2026-12-15 08:30Z 成功快照:链接模式 +/en/blog/*(3) −/blog/*(3);体积 0KB→0KB",
    );
  });

  it("表头变化单独报出;无 prevAt 不带时间前缀", () => {
    const text = diffHtml(
      `<table><tr><th>输入价格</th><th>输出价格</th></tr></table>`,
      `<table><tr><th>价格</th><th>输出价格</th></tr></table>`,
      null,
    );
    expect(text).toBe("链接模式无变化;表头 −「输入价格」 +「价格」;体积 0KB→0KB");
  });

  it("模式与表头都没变 → 明说无变化(体积差是唯一线索)", () => {
    const text = diffHtml(KIMI_BEFORE, KIMI_BEFORE, null);
    expect(text).toBe("链接模式无变化;体积 0KB→0KB");
  });

  it("变化多于 3 项只报 top3(按计数)", () => {
    const before = ["alpha", "beta", "gamma", "delta"]
      .map((s) => `<a href="/${s}/a-1">x</a>`)
      .join("");
    const after = ["omega", "sigma", "theta", "zeta"]
      .map((s) => `<a href="/${s}/b-2">x</a><a href="/${s}/b-2">x</a>`)
      .join("");
    const text = diffHtml(before, after, null);
    // 加侧 4 个模式各计 2,只报前 3;减侧 4 个模式各计 1,只报前 3
    expect(text).toMatch(
      /^链接模式 \+\/omega\/\*\(2\) \+\/sigma\/\*\(2\) \+\/theta\/\*\(2\) −\/alpha\/\*\(1\) −\/beta\/\*\(1\) −\/gamma\/\*\(1\);体积 0KB→0KB$/,
    );
  });
});
