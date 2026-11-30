/**
 * 机器面 Markdown 变体 + 引用回链标记的回归锚(2026-11-29 GEO 批):
 * 带斜杠形态 /post/<id>-<slug>/.md 曾 404(线上实测),agent 照 llms.txt 指引
 * 拼 URL 必然命中该形态——这条不变量不能回归。
 */
import { describe, expect, it } from "vitest";

import { CITE_PARAM, parseCiteParam, withCiteParam } from "./citation";
import { markdownVariantTarget, wantsMarkdown } from "./markdown-variant";

describe("markdownVariantTarget(三种机器面形态)", () => {
  it("① 无尾斜杠 .md 形态 → 内部目标", () => {
    expect(markdownVariantTarget("/post/336-workbuddy.md")).toBe("/md/post/336-workbuddy");
  });

  it("② canonical + /.md 形态(agent 照指引拼出的形态,曾 404)", () => {
    expect(markdownVariantTarget("/post/336-workbuddy/.md")).toBe("/md/post/336-workbuddy");
  });

  it("③ canonical + Accept: text/markdown 协商 → 内部目标", () => {
    expect(markdownVariantTarget("/post/336-workbuddy/", "text/markdown")).toBe(
      "/md/post/336-workbuddy",
    );
  });

  it("浏览器形态不换内容(Accept 同现 text/html → 照常渲染页面)", () => {
    expect(
      markdownVariantTarget(
        "/post/336-workbuddy/",
        "text/html,application/xhtml+xml,text/markdown",
      ),
    ).toBeNull();
    expect(markdownVariantTarget("/post/336-workbuddy/", "text/html")).toBeNull();
  });

  it("非文章路径不命中(其它页面没有 Markdown 形态)", () => {
    expect(markdownVariantTarget("/pricing/", "text/markdown")).toBeNull();
    expect(markdownVariantTarget("/llms.txt", "text/markdown")).toBeNull();
  });

  it("非 id 锚定形态不命中(与路由侧 404 口径一致)", () => {
    expect(markdownVariantTarget("/post/not-a-number.md")).toBeNull();
    expect(markdownVariantTarget("/post/not-a-number/.md")).toBeNull();
  });
});

describe("wantsMarkdown", () => {
  it("只认 text/markdown,且与 text/html 同现时以 HTML 为准", () => {
    expect(wantsMarkdown("text/markdown")).toBe(true);
    expect(wantsMarkdown("text/markdown;q=0.9, text/html;q=0.8")).toBe(false);
    expect(wantsMarkdown("text/html")).toBe(false);
    expect(wantsMarkdown("*/*")).toBe(false);
    expect(wantsMarkdown(null)).toBe(false);
  });
});

describe("引用回链标记(?c=ai)", () => {
  it("加标记:无 query 用 ? 已有 query 用 &", () => {
    expect(withCiteParam("/pricing/model/kling-4-0/")).toBe("/pricing/model/kling-4-0/?c=ai");
    expect(withCiteParam("/pricing/?v=kling")).toBe("/pricing/?v=kling&c=ai");
  });

  it("解析:只认 ai,其他值不归因", () => {
    expect(parseCiteParam("ai")).toBe("ai");
    expect(parseCiteParam("spam")).toBeNull();
    expect(parseCiteParam(null)).toBeNull();
    expect(CITE_PARAM).toBe("c");
  });
});
