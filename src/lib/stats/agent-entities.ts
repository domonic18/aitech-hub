/**
 * agent 取数的「有没有」判定(GEO 第 3 周批):模型/厂商 slug → 状态类。
 *
 * 为什么单独缓存:slug 清单来自整表读(牌价表数百行),而 agent 请求逐条到达——
 * 每请求查一次库会把读侧拖成热点。清单变化很慢(采集日更),故进程内缓存 10 分钟。
 *
 * 判定口径与页面路由**同源**(model-page-read 的 slug 清单):页面能出 = 命中,
 * 页面 404 = 未收录(= 一条扩源需求信号)。
 */
import { listAllModelSlugs, listProviderPageSlugs } from "@/lib/pricing/model-page-read";

import type { AgentRequest, AgentStatusClass } from "./agent";

/** 清单缓存时长(10 分钟):牌价表日更级变化,秒级新鲜度无意义 */
const CACHE_TTL_MS = 600_000;

interface SlugSets {
  models: Set<string>;
  providers: Set<string>;
}

let cache: { at: number; sets: SlugSets } | null = null;

async function loadSets(): Promise<SlugSets> {
  const now = Date.now();
  if (cache !== null && now - cache.at < CACHE_TTL_MS) return cache.sets;
  const [models, providers] = await Promise.all([listAllModelSlugs(), listProviderPageSlugs()]);
  const sets: SlugSets = {
    models: new Set(models),
    providers: new Set(providers),
  };
  cache = { at: now, sets };
  return sets;
}

/**
 * 一个 agent 取数请求的状态类:命中 / 未收录 / 异常。
 *
 * 查库失败一律记「异常」而不是「未收录」——两者含义相反(扩源信号 vs 采集故障),
 * 混在一起会把一次数据库抖动变成一批假的扩源需求。
 */
export async function agentStatusOf(req: AgentRequest): Promise<AgentStatusClass> {
  try {
    const sets = await loadSets();
    const set = req.entityKind === "model" ? sets.models : sets.providers;
    return set.has(req.entityKey) ? "ok" : "not_found";
  } catch {
    return "error";
  }
}
