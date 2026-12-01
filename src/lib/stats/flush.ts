/**
 * 统计缓冲落库(worker 每 60s 调用,批C 从 service 平移):
 * 读取 Redis 日缓冲键(stats:buf:*),RENAME 私有键后落聚合表
 * (stats_visit/referrer/page/client/region/post_view_daily/geo_daily + views_count 累加)。
 * 键形契约只在 keys.ts 里定义:本文件经 parseBufferKey 反解,写侧经 bufferKey 构造,
 * 两侧不再各持一份下标。(复杂聚合 SQL 集中本文件,$executeRaw 仅 service 层内合法,
 * arch/05-services §2。)
 */
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { logError } from "@/lib/logger";
import { redis } from "@/lib/redis";
import {
  isAgentStatusClass,
  isAgentSurface,
  type AgentStatusClass,
  type AgentSurface,
} from "./agent";
import { isGeoSurface, type GeoSurface } from "./geo";
import {
  BUFFER_SCAN_MATCH,
  BUFFER_TTL_SECONDS,
  FLUSHING_TTL_SECONDS,
  flushingKey,
  parseBufferKey,
} from "./keys";

async function scanBufferKeys(): Promise<string[]> {
  const keys: string[] = [];
  let cursor = "0";
  do {
    const [next, batch] = await redis.scan(cursor, "MATCH", BUFFER_SCAN_MATCH, "COUNT", 500);
    cursor = next;
    keys.push(...batch);
  } while (cursor !== "0");
  return keys;
}

export interface FlushSummary {
  keysFlushed: number;
  postRows: number;
}

/**
 * 缓冲落库:RENAME 到私有键后再读(HGETALL 与 DEL 之间的新增事件留在原键,
 * 下轮再刷),按键形态分发到对应聚合表;失败把计数字段合并回数据键,下轮重试。
 */
export async function flushStatsBuffer(): Promise<FlushSummary> {
  const keys = await scanBufferKeys();
  let keysFlushed = 0;
  let postRows = 0;
  for (const key of keys) {
    const tmp = flushingKey(Math.random().toString(36).slice(2), key);
    try {
      await redis.rename(key, tmp);
    } catch {
      continue; // 键已被处理或过期
    }
    // 先钉死私有键的过期再聚合:崩溃在 DEL 之前也不会留下永久键。
    // RENAME 继承源键 TTL,不能让私有键的寿命寄望于源键(历史上文章 PV 缓冲无 TTL)。
    // TTL 用 FLUSHING_TTL_SECONDS 而非源键的 48h 兜底值:暂存键只该活过本轮。
    await redis.expire(tmp, FLUSHING_TTL_SECONDS).catch(() => undefined);
    let fields: Record<string, string> = {};
    try {
      fields = await redis.hgetall(tmp);
      postRows += await applyBufferKey(key, fields);
      await redis.del(tmp);
      keysFlushed++;
    } catch (e) {
      logError("stats.flush.failed", { key, error: e });
      // 还原走「逐字段合并」而非 RENAME:flush 期间新 beacon 可能已重建源键,
      // 而 RENAME 会覆盖目标键,把这段时间的新增抹掉。缓冲全是计数字段,
      // HINCRBY 合并与 RENAME 等价且无损。
      await mergeBack(key, fields);
      await redis.del(tmp).catch(() => undefined);
    }
  }
  return { keysFlushed, postRows };
}

/** 把暂存键里已读出的计数合并回数据键,并重新钉回缓冲兜底 TTL */
async function mergeBack(key: string, fields: Record<string, string>): Promise<void> {
  const pipe = redis.pipeline();
  for (const [field, value] of Object.entries(fields)) {
    const count = Number.parseInt(value, 10);
    if (Number.isFinite(count) && count !== 0) pipe.hincrby(key, field, count);
  }
  pipe.expire(key, BUFFER_TTL_SECONDS);
  await pipe.exec().catch(() => undefined);
}

async function applyBufferKey(key: string, fields: Record<string, string>): Promise<number> {
  const buf = parseBufferKey(key); // 键形契约见 keys.ts,此处只按判别联合分发
  if (!buf) return 0;
  switch (buf.kind) {
    case "visit":
      await upsertVisit(buf.day, num(fields.pv), num(fields.uv));
      return 0;
    case "ref":
      await upsertReferrers(buf.day, fields);
      return 0;
    case "page":
      await upsertPages(buf.day, fields, buf.metric === "pv");
      return 0;
    case "client":
      await upsertClients(buf.day, fields);
      return 0;
    case "post": {
      const ids = Object.keys(fields);
      for (const id of ids) {
        await upsertPostView(buf.day, id, num(fields[id]));
      }
      return ids.length;
    }
    case "geo":
      await upsertGeo(buf.day, fields);
      return 0;
    case "agent":
      await upsertAgent(buf.day, fields);
      return 0;
    case "region":
      await upsertRegion(buf.day, fields);
      return 0;
  }
}

function num(v: string | undefined): number {
  return Math.max(0, Number.parseInt(v ?? "0", 10) || 0);
}

async function upsertVisit(day: string, pv: number, uv: number): Promise<void> {
  if (pv <= 0 && uv <= 0) return;
  await prisma.$executeRaw`
    INSERT INTO stats_visit_daily (stat_date, pv, uv)
    VALUES (${day}::date, ${pv}, ${uv})
    ON CONFLICT (stat_date)
    DO UPDATE SET pv = stats_visit_daily.pv + EXCLUDED.pv, uv = stats_visit_daily.uv + EXCLUDED.uv`;
}

async function upsertReferrers(day: string, fields: Record<string, string>): Promise<void> {
  const rows = Object.entries(fields)
    .map(([k, v]) => {
      const [sourceClass, sourceName, metric] = k.split("|");
      return {
        sourceClass,
        sourceName,
        pv: metric === "pv" ? num(v) : 0,
        uv: metric === "uv" ? num(v) : 0,
      };
    })
    .filter((r) => r.pv > 0 || r.uv > 0);
  if (rows.length === 0) return;
  await prisma.$transaction(
    rows.map(
      (r) => prisma.$executeRaw`
      INSERT INTO stats_referrer_daily (stat_date, source_class, source_name, pv, uv)
      VALUES (${day}::date, ${r.sourceClass}, ${r.sourceName}, ${r.pv}, ${r.uv})
      ON CONFLICT (stat_date, source_class, source_name)
      DO UPDATE SET pv = stats_referrer_daily.pv + EXCLUDED.pv, uv = stats_referrer_daily.uv + EXCLUDED.uv`,
    ),
  );
}

async function upsertPages(
  day: string,
  fields: Record<string, string>,
  isPv: boolean,
): Promise<void> {
  const rows = Object.entries(fields)
    .map(([path, v]) => ({ path, pv: isPv ? num(v) : 0, uv: isPv ? 0 : num(v) }))
    .filter((r) => r.pv > 0 || r.uv > 0);
  if (rows.length === 0) return;
  await prisma.$transaction(
    rows.map(
      (r) => prisma.$executeRaw`
      INSERT INTO stats_page_daily (stat_date, path, pv, uv)
      VALUES (${day}::date, ${r.path.slice(0, 500)}, ${r.pv}, ${r.uv})
      ON CONFLICT (stat_date, path)
      DO UPDATE SET ${isPv ? Prisma.sql`pv = stats_page_daily.pv + EXCLUDED.pv` : Prisma.sql`uv = stats_page_daily.uv + EXCLUDED.uv`}`,
    ),
  );
}

async function upsertClients(day: string, fields: Record<string, string>): Promise<void> {
  const rows = Object.entries(fields)
    .map(([k, v]) => {
      const [browser, os, deviceType] = k.split("|");
      return { browser, os, deviceType, pv: num(v) };
    })
    .filter((r) => r.pv > 0);
  if (rows.length === 0) return;
  await prisma.$transaction(
    rows.map(
      (r) => prisma.$executeRaw`
      INSERT INTO stats_client_daily (stat_date, browser, os, device_type, pv)
      VALUES (${day}::date, ${r.browser.slice(0, 50)}, ${r.os.slice(0, 50)}, ${r.deviceType.slice(0, 20)}, ${r.pv})
      ON CONFLICT (stat_date, browser, os, device_type)
      DO UPDATE SET pv = stats_client_daily.pv + EXCLUDED.pv`,
    ),
  );
}

/**
 * GEO 机器面抓取(2026-10-09 方案A):缓冲字段 `surface|botName|postId`,
 * 面别经 isGeoSurface 收窄防脏键;post_id 空串占位(llms 两面/非 id 形态段)。
 */
async function upsertGeo(day: string, fields: Record<string, string>): Promise<void> {
  const rows = Object.entries(fields)
    .map(([k, v]) => {
      const [surface, botName, postId] = k.split("|");
      return { surface, botName, postId, pv: num(v) };
    })
    .filter(
      (r): r is typeof r & { surface: GeoSurface } =>
        r.surface !== undefined && isGeoSurface(r.surface) && !!r.botName && r.pv > 0,
    );
  if (rows.length === 0) return;
  await prisma.$transaction(
    rows.map(
      (r) => prisma.$executeRaw`
      INSERT INTO stats_geo_daily (stat_date, surface, bot_name, post_id, pv)
      VALUES (${day}::date, ${r.surface}, ${r.botName.slice(0, 50)}, ${r.postId.slice(0, 20)}, ${r.pv})
      ON CONFLICT (stat_date, surface, bot_name, post_id)
      DO UPDATE SET pv = stats_geo_daily.pv + EXCLUDED.pv`,
    ),
  );
}

/**
 * agent 取数台账(GEO 第 3 周批):缓冲字段
 * `surface|agent|entityKind|entityKey|statusClass`,维度与状态类经类型收窄防脏键。
 */
async function upsertAgent(day: string, fields: Record<string, string>): Promise<void> {
  const rows = Object.entries(fields)
    .map(([k, v]) => {
      const [surface, agent, entityKind, entityKey, statusClass] = k.split("|");
      return { surface, agent, entityKind, entityKey, statusClass, pv: num(v) };
    })
    .filter(
      (r): r is typeof r & { surface: AgentSurface; statusClass: AgentStatusClass } =>
        r.surface !== undefined &&
        isAgentSurface(r.surface) &&
        r.statusClass !== undefined &&
        isAgentStatusClass(r.statusClass) &&
        !!r.agent &&
        r.pv > 0,
    );
  if (rows.length === 0) return;
  await prisma.$transaction(
    rows.map(
      (r) => prisma.$executeRaw`
      INSERT INTO stats_agent_daily (stat_date, agent, surface, entity_kind, entity_key, status_class, pv)
      VALUES (${day}::date, ${r.agent.slice(0, 50)}, ${r.surface}, ${(r.entityKind ?? "none").slice(0, 20)},
              ${(r.entityKey ?? "").slice(0, 100)}, ${r.statusClass}, ${r.pv})
      ON CONFLICT (stat_date, agent, surface, entity_kind, entity_key, status_class)
      DO UPDATE SET pv = stats_agent_daily.pv + EXCLUDED.pv`,
    ),
  );
}

/**
 * 访客地区分布(2026-11-25 方案① 一期):缓冲字段 `country|province|pv|uv`
 * (国内省级、境外 province 空串),与 ref 同口径增量落 stats_region_daily;
 * 未解析到地区的 PV 不入本表(站点总口径不受影响)。
 */
async function upsertRegion(day: string, fields: Record<string, string>): Promise<void> {
  const rows = Object.entries(fields)
    .map(([k, v]) => {
      const [country, province, metric] = k.split("|");
      return {
        country,
        province,
        pv: metric === "pv" ? num(v) : 0,
        uv: metric === "uv" ? num(v) : 0,
      };
    })
    .filter((r) => r.pv > 0 || r.uv > 0);
  if (rows.length === 0) return;
  await prisma.$transaction(
    rows.map(
      (r) => prisma.$executeRaw`
      INSERT INTO stats_region_daily (stat_date, country, province, pv, uv)
      VALUES (${day}::date, ${r.country.slice(0, 64)}, ${r.province.slice(0, 64)}, ${r.pv}, ${r.uv})
      ON CONFLICT (stat_date, country, province)
      DO UPDATE SET pv = stats_region_daily.pv + EXCLUDED.pv, uv = stats_region_daily.uv + EXCLUDED.uv`,
    ),
  );
}

/**
 * 文章 PV:日行 UPSERT + 总数累加(与迁移来的历史阅读数直接累加,requirement §3.5)。
 * 总数累加走裸 SQL 不经 prisma.post.update:update 会连带 @updatedAt,后台文章列表
 * (updatedAt desc)被访问即浮到最前(2026-10-07 反馈);此处 views_count 单列自增,
 * updated_at 保持编辑语义。
 */
async function upsertPostView(day: string, postId: string, count: number): Promise<void> {
  if (count <= 0) return;
  const id = BigInt(postId);
  await prisma.$transaction([
    prisma.$executeRaw`
      INSERT INTO stats_post_view_daily (post_id, view_date, count)
      VALUES (${id}, ${day}::date, ${count})
      ON CONFLICT (post_id, view_date)
      DO UPDATE SET count = stats_post_view_daily.count + EXCLUDED.count`,
    prisma.$executeRaw`
      UPDATE content_post SET views_count = views_count + ${count} WHERE id = ${id}`,
  ]);
}
