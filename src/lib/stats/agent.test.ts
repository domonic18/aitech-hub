/**
 * agent 取数面分类的单测锚(GEO 第 3 周批)。
 *
 * 判据:维度页路径 → 面别 + 实体;slug 拼错也要留痕(那是扩源信号)。
 */
import { describe, expect, it } from "vitest";

import { classifyAgentRequest, sanitizeEntityKey } from "./agent";

describe("classifyAgentRequest", () => {
  it("模型页 → model_page + 模型 slug", () => {
    expect(classifyAgentRequest("/pricing/model/kling-4-0")).toEqual({
      surface: "model_page",
      entityKind: "model",
      entityKey: "kling-4-0",
    });
  });

  it("厂商页 → provider_page + 厂商 slug", () => {
    expect(classifyAgentRequest("/pricing/provider/kuaishou-kling")).toEqual({
      surface: "provider_page",
      entityKind: "provider",
      entityKey: "kuaishou-kling",
    });
  });

  it("尾斜杠容忍", () => {
    expect(classifyAgentRequest("/pricing/model/deepseek-v3-2/")?.entityKey).toBe("deepseek-v3-2");
  });

  it("非维度页 → null(不把普通页面记成 agent 取数)", () => {
    expect(classifyAgentRequest("/pricing/")).toBeNull();
    expect(classifyAgentRequest("/")).toBeNull();
    expect(classifyAgentRequest("/post/123-slug")).toBeNull();
    expect(classifyAgentRequest("/llms.txt")).toBeNull();
  });

  it("slug 拼错也留痕(洗成可入库的键,不丢弃信号)", () => {
    const r = classifyAgentRequest("/pricing/model/GPT 5.2!!");
    expect(r).not.toBeNull();
    expect(r?.entityKey).toBe("gpt-5.2");
  });

  it("空 slug → null", () => {
    expect(classifyAgentRequest("/pricing/model/")).toBeNull();
  });
});

describe("sanitizeEntityKey", () => {
  it("只留可入库字符并限长", () => {
    expect(sanitizeEntityKey("A/B?c=1")).toBe("a-b-c-1");
    expect(sanitizeEntityKey("x".repeat(200))).toHaveLength(100);
  });
});
