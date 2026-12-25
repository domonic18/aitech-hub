/**
 * 注册式检索源内核纯函数单测:nestField 嵌套路径展开;buildFieldConditions
 * 词项 × 字段 OR(无 label 与旧口径逐字节一致);字段 label 命中退化为「字段有值」
 * (双向子串、单字不触发),不依赖任何域内同义词表。
 */
import { describe, expect, it } from "vitest";

import { buildFieldConditions, nestField, type SearchField } from "./search-source";

describe("nestField", () => {
  it("单段与多段路径展开为 Prisma 嵌套 where", () => {
    expect(nestField("title", { contains: "x", mode: "insensitive" })).toEqual({
      title: { contains: "x", mode: "insensitive" },
    });
    expect(nestField("model.displayName", { contains: "x", mode: "insensitive" })).toEqual({
      model: { displayName: { contains: "x", mode: "insensitive" } },
    });
  });
});

describe("buildFieldConditions", () => {
  const fields: readonly SearchField[] = [
    { path: "title" },
    { path: "summary" },
    { path: "freeTier", label: "免费额度" },
    { path: "model.displayName" },
  ];

  it("无 label 字段逐词展平 contains insensitive(与旧 buildTermOr 一致)", () => {
    expect(buildFieldConditions(["mcp"], [{ path: "title" }, { path: "summary" }])).toEqual([
      { title: { contains: "mcp", mode: "insensitive" } },
      { summary: { contains: "mcp", mode: "insensitive" } },
    ]);
  });

  it("词项命中字段展示名 → 该字段退化为 not null(其余字段仍 contains)", () => {
    const out = buildFieldConditions(["免费额度"], fields);
    expect(out).toEqual([
      { title: { contains: "免费额度", mode: "insensitive" } },
      { summary: { contains: "免费额度", mode: "insensitive" } },
      { freeTier: { not: null } },
      { model: { displayName: { contains: "免费额度", mode: "insensitive" } } },
    ]);
  });

  it("双向子串:词项包含展示名(免费额度福利)也命中", () => {
    const out = buildFieldConditions(["免费额度福利"], fields);
    expect(out).toContainEqual({ freeTier: { not: null } });
  });

  it("单字词项不触发 label 退化(防过宽);未声明 label 的字段不退化", () => {
    const out = buildFieldConditions(["免", "额"], fields);
    expect(out.filter((c) => "freeTier" in c && c.freeTier !== undefined)).toEqual([
      { freeTier: { contains: "免", mode: "insensitive" } },
      { freeTier: { contains: "额", mode: "insensitive" } },
    ]);
    expect(out).toContainEqual({ title: { contains: "免", mode: "insensitive" } });
  });

  it("空词项 → []", () => {
    expect(buildFieldConditions([], fields)).toEqual([]);
  });
});
