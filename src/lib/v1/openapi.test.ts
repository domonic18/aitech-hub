/**
 * OpenAPI 契约构造单测(GEO 第 4 周批):结构完整性回归锚——四条路径、
 * 许可/配额声明、schema 引用可解析。纯函数零 mock。
 */
import { describe, expect, it } from "vitest";

import { buildV1OpenApi } from "./openapi";

describe("buildV1OpenApi", () => {
  const doc = buildV1OpenApi("https://example.com") as {
    openapi: string;
    info: { license: { name: string }; description: string };
    servers: Array<{ url: string }>;
    paths: Record<string, unknown>;
    components: { schemas: Record<string, unknown> };
  };

  it("3.1 文档 + 服务器地址", () => {
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.servers[0]?.url).toBe("https://example.com");
  });

  it("四条数据路径齐全", () => {
    expect(Object.keys(doc.paths).sort()).toEqual([
      "/api/v1/index/daily",
      "/api/v1/meta",
      "/api/v1/pricing/models",
      "/api/v1/pricing/models/{slug}",
    ]);
  });

  it("许可与口径声明:CC BY 4.0 + 基准档非最低价 + 配额", () => {
    expect(doc.info.license.name).toBe("CC BY 4.0");
    expect(doc.info.description).toContain("5000");
    expect(doc.info.description).toContain("basis_is_floor");
  });

  it("schema 齐全且 $ref 都可解析", () => {
    expect(Object.keys(doc.components.schemas).sort()).toEqual([
      "EciModel",
      "Error",
      "IndexPoint",
      "PricingItem",
      "Tier",
    ]);
    const refs = [...JSON.stringify(doc).matchAll(/"#\/components\/schemas\/([A-Za-z]+)"/g)];
    for (const [, name] of refs) {
      expect(doc.components.schemas[name!]).toBeDefined();
    }
  });

  it("PricingItem 契约关键字段:口径句 / is_entry_price / citation / 可核验四件套", () => {
    const props = (doc.components.schemas.PricingItem as { properties: Record<string, unknown> })
      .properties;
    expect(Object.keys(props)).toEqual(
      expect.arrayContaining([
        "price_basis",
        "is_entry_price",
        "basis_is_floor",
        "citation",
        "license",
        "data_as_of",
        "source_crawled_at",
        "source_url",
        "credit_rate",
        "tiers",
      ]),
    );
  });
});
