/**
 * agent 取数面分类(GEO 第 3 周批,2026-11-30):路径 → 面别 + 实体 + 状态维度。
 *
 * 为什么要单独一张台账(而不是扩 stats_geo_daily):geo_daily 的主键是
 * (date, surface, bot, post),**加不了「模型」维度**(加列即改主键),而
 * 「agent 拉了哪个模型、拿到没有」正是扩源 backlog 的唯一来源——agent 拉
 * gpt-5.2 得到 404 = 一条扩源需求。故另起 stats_agent_daily。
 *
 * 纯函数、零 IO(同 bots.ts/geo.ts 纪律:边缘环境安全,勿引 node:crypto 系模块)。
 * 状态类(status_class)不在这里判——那要查库,由服务端侧 agent-entities.ts 解析;
 * 本模块只管「这个请求想拿什么」。
 */

export type AgentSurface =
  "model_page" | "provider_page" | "pricing_api" | "index_api" | "pricing_mcp";

export type AgentEntityKind = "model" | "provider" | "post" | "none";

export type AgentStatusClass = "ok" | "not_found" | "error";

/** 一个 agent 取数请求的「想拿什么」 */
export interface AgentRequest {
  surface: AgentSurface;
  entityKind: AgentEntityKind;
  /** 模型/厂商 slug(无实体维度时空串) */
  entityKey: string;
}

/** 维度页路径:/pricing/model/<slug> 与 /pricing/provider/<slug> */
const MODEL_PAGE_RE = /^\/pricing\/model\/([^/]+)$/;
const PROVIDER_PAGE_RE = /^\/pricing\/provider\/([^/]+)$/;

/** 实体键清洗:只留可入库字符(表列 varchar(100)),去尾斜杠与杂符 */
export function sanitizeEntityKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
}

/**
 * 路径 → agent 取数请求;非维度页返回 null。
 *
 * slug 形态**不做合法性校验**:agent 拼错 slug 本身就是我们要的信号
 * (它想抓一个我们没有的模型),洗成可入库的键即可,不必拦。
 */
export function classifyAgentRequest(rawPath: string): AgentRequest | null {
  const p = rawPath.length > 1 && rawPath.endsWith("/") ? rawPath.slice(0, -1) : rawPath;
  const model = MODEL_PAGE_RE.exec(p);
  if (model) {
    const key = sanitizeEntityKey(model[1] ?? "");
    if (key === "") return null;
    return { surface: "model_page", entityKind: "model", entityKey: key };
  }
  const provider = PROVIDER_PAGE_RE.exec(p);
  if (provider) {
    const key = sanitizeEntityKey(provider[1] ?? "");
    if (key === "") return null;
    return { surface: "provider_page", entityKind: "provider", entityKey: key };
  }
  return null;
}

/** 后台展示名(面别 → 中文标签) */
export const AGENT_SURFACE_LABELS: Record<AgentSurface, string> = {
  model_page: "模型维度页",
  provider_page: "厂商维度页",
  pricing_api: "牌价 API",
  index_api: "指数 API",
  pricing_mcp: "牌价 MCP",
};

/** 状态类 → 中文标签 */
export const AGENT_STATUS_LABELS: Record<AgentStatusClass, string> = {
  ok: "命中",
  not_found: "未收录(扩源信号)",
  error: "异常",
};

/** 库列值 → 类型收窄(flush 与查询侧共用) */
export function isAgentSurface(v: string): v is AgentSurface {
  return v in AGENT_SURFACE_LABELS;
}

export function isAgentStatusClass(v: string): v is AgentStatusClass {
  return v in AGENT_STATUS_LABELS;
}
