/**
 * /api/v1 数据面的请求门禁(GEO 第 4 周批,plan §5.2 配套):
 * - **匿名只读 + 日配额**:按 IP+UA 指纹(visitorHash 同款,不落明文 IP)计日配额,
 *   超限 429 + Retry-After;Redis 抖动放行(护栏非计费,口径同 search answer RL);
 * - **ETag/304**:响应体 sha256 做强 ETag,If-None-Match 命中回 304(省算力,
 *   agent 缓存得舒服);
 * - **agent 取数入账**:命名爬虫打数据面 → stats_agent_daily(pricing_api/index_api
 *   面,plan §7.2 设计的观测维度);真人/长尾 agent 不记(宁缺勿滥口径同第 3 周批)。
 *
 * 对外契约不用内部 {code,message,data} 包络:公开数据面是给 agent 消费的,
 * 直出 JSON + 标准 HTTP 状态码(404/429)。
 */
import { createHash } from "node:crypto";

import { type NextRequest, NextResponse } from "next/server";

import { env } from "@/lib/env";
import { clientIp } from "@/lib/http/request";
import { classifyBotUa } from "@/lib/stats/bots";
import { visitorHash } from "@/lib/stats/classify";
import { type AgentRequest, type AgentStatusClass } from "@/lib/stats/agent";
import { ingestAgentFetch } from "@/lib/stats/ingest";
import { redis } from "@/lib/redis";

/** 匿名日配额(plan §5.2 初值 5000 req/day;PAT 高配额是第 5 周公开 MCP 的事) */
export const V1_DAILY_QUOTA = 5000;

/** 浏览器/agent 侧缓存时长(与 /pricing/ 的 ISR 节奏一致) */
export const V1_CACHE_MAX_AGE = 300;

/** 配额日界(UTC 自然日;Retry-After 到下一个 UTC 零点) */
function quotaDay(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

/** 访客指纹(同 UV 口径:sha256(盐+IP+UA) 前 32 位,不落明文 IP) */
export function v1VisitorKey(req: Pick<NextRequest, "headers">): string {
  const ua = req.headers.get("user-agent") ?? "";
  return visitorHash(env.AUTH_SECRET, clientIp(req), ua);
}

export interface V1Quota {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** 配额重置秒数(429 的 Retry-After) */
  retryAfter: number;
}

/** 消耗一次配额;Redis 故障放行(护栏非计费) */
export async function consumeV1Quota(visitorKey: string): Promise<V1Quota> {
  const day = quotaDay();
  const key = `v1:quota:${day}:${visitorKey}`;
  try {
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 172_800);
    const reset = new Date();
    reset.setUTCHours(24, 0, 0, 0);
    return {
      allowed: n <= V1_DAILY_QUOTA,
      limit: V1_DAILY_QUOTA,
      remaining: Math.max(0, V1_DAILY_QUOTA - n),
      retryAfter: Math.max(1, Math.ceil((reset.getTime() - Date.now()) / 1000)),
    };
  } catch {
    return { allowed: true, limit: V1_DAILY_QUOTA, remaining: V1_DAILY_QUOTA, retryAfter: 0 };
  }
}

/** 响应体 → 强 ETag(同数据同串;sha256 截 32 位足够防碰撞) */
export function etagOf(body: string): string {
  return `"${createHash("sha256").update(body).digest("hex").slice(0, 32)}"`;
}

/** If-None-Match 命中判定(纯函数:任意弱/强形态等值即命中) */
export function notModified(ifNoneMatch: string | null, etag: string): boolean {
  if (ifNoneMatch === null) return false;
  return ifNoneMatch
    .split(",")
    .map((s) => s.trim().replace(/^W\//, ""))
    .includes(etag);
}

function rateHeaders(quota: V1QuotaState): Record<string, string> {
  return {
    "Cache-Control": `public, max-age=${V1_CACHE_MAX_AGE}, s-maxage=${V1_CACHE_MAX_AGE}`,
    "X-RateLimit-Limit": String(quota.limit),
    "X-RateLimit-Remaining": String(quota.remaining),
  };
}

interface V1QuotaState {
  limit: number;
  remaining: number;
}

/** 数据 → 200/304 响应(带缓存与配额头) */
export function v1Json(
  data: unknown,
  quota: V1QuotaState,
  req: Pick<NextRequest, "headers">,
): NextResponse {
  const body = JSON.stringify(data);
  const etag = etagOf(body);
  const headers = rateHeaders(quota);
  if (notModified(req.headers.get("if-none-match"), etag)) {
    return new NextResponse(null, { status: 304, headers: { ...headers, ETag: etag } });
  }
  return new NextResponse(body, {
    status: 200,
    headers: { ...headers, ETag: etag, "Content-Type": "application/json; charset=utf-8" },
  });
}

/** 429(超配额) */
export function v1TooMany(quota: V1Quota): NextResponse {
  return NextResponse.json(
    { error: "quota_exceeded", message: "daily quota exceeded, retry later" },
    {
      status: 429,
      headers: {
        "Retry-After": String(quota.retryAfter),
        "X-RateLimit-Limit": String(quota.limit),
        "X-RateLimit-Remaining": "0",
      },
    },
  );
}

/** 404(未知实体;error 形态与 429 同族,agent 好判) */
export function v1NotFound(what: string): NextResponse {
  return NextResponse.json({ error: "not_found", message: `${what} not found` }, { status: 404 });
}

/**
 * 命名爬虫打数据面 → agent 取数台账(pricing_api/index_api 面)。
 * status 由调用方按实体有无给(未知 model_key 记 not_found——扩源信号)。
 * 统计尽力而为:redis 抖动只吞不抛(数据面响应不能被观测面拖垮)。
 */
export async function ingestV1AgentFetch(
  req: Pick<NextRequest, "headers">,
  agentReq: AgentRequest,
  status: AgentStatusClass = "ok",
): Promise<void> {
  const bot = classifyBotUa(req.headers.get("user-agent"));
  if (!bot) return;
  try {
    await ingestAgentFetch(agentReq, bot.name, status);
  } catch {
    /* 尽力而为 */
  }
}
