/**
 * /api/v1 数据面的读侧(GEO 第 4 周批):列表/单模型/指数/meta 的取数与纯函数。
 *
 * 列表口径:
 * - 筛选 provider/modality/unit 在内存做(全量行 ISR 同源,量级 ≤数百行);
 * - 稳定排序 slug asc + **keyset 游标**(cursor=最后一行的 slug)——行集变动不重、不漏;
 * - `updated_since` 做增量拉取(行最后一次采集写入;无法判定时间的行不返回,不臆测)。
 */
import { prisma } from "@/lib/db";
import { modelDisplayName, listModelPage } from "@/lib/pricing/model-page-read";
import { listPublicPricing } from "@/lib/pricing/read";
import { effectiveModality, type PublicModelRow } from "@/lib/pricing/public";
import { siteUrl } from "@/lib/seo/site";

import { V1_DAILY_QUOTA } from "./gate";
import { modelSlugOf, serializePricingItem, V1_LICENSE, type V1PricingItem } from "./serialize";

/** 单页上限(100 条;超量走 cursor 翻页) */
export const V1_PAGE_LIMIT = 100;

// ---------- 纯函数(单测锚) ----------

/** ISO/日期参数解析:YYYY-MM-DD 或完整 ISO;非法 → null(不猜) */
export function parseV1Date(raw: string | null): Date | null {
  if (raw === null || raw === "") return null;
  const t = Date.parse(raw);
  return Number.isNaN(t) ? null : new Date(t);
}

/** 列表筛选(provider 精确 / modality 生效模态 / unit 计价单位);空参数=不过滤 */
export function applyV1Filters(
  rows: PublicModelRow[],
  f: { provider: string | null; modality: string | null; unit: string | null },
): PublicModelRow[] {
  return rows.filter(
    (r) =>
      (f.provider === null || r.providerKey === f.provider) &&
      (f.modality === null || effectiveModality(r) === f.modality) &&
      (f.unit === null || r.priceUnit === f.unit),
  );
}

/** 增量过滤:updated_since 之后有采集写入的行;无法判定时间的行不返回 */
export function filterUpdatedSince(rows: PublicModelRow[], since: Date | null): PublicModelRow[] {
  if (since === null) return rows;
  return rows.filter((r) => {
    if (r.sourceCrawledAt === undefined) return false;
    const t = Date.parse(r.sourceCrawledAt);
    return !Number.isNaN(t) && t >= since.getTime();
  });
}

/** keyset 翻页:cursor=上一页最后一行的 slug;稳定排序 slug asc */
export function pageByCursor<T extends { slug: string }>(
  items: T[],
  cursor: string | null,
  limit: number,
): { page: T[]; nextCursor: string | null } {
  const sorted = [...items].sort((a, b) => a.slug.localeCompare(b.slug));
  const start =
    cursor === null || cursor === ""
      ? 0
      : sorted.findIndex((it) => it.slug.localeCompare(cursor) > 0);
  const page = start < 0 ? [] : sorted.slice(start, start + limit);
  const nextCursor =
    page.length === limit && start + limit < sorted.length ? (page.at(-1)?.slug ?? null) : null;
  return { page, nextCursor };
}

// ---------- 取数 ----------

/** 列表:全量行 → 筛选 → 增量 → 序列化 → 翻页 */
export async function listV1Pricing(f: {
  provider: string | null;
  modality: string | null;
  unit: string | null;
  cursor: string | null;
  updatedSince: Date | null;
}): Promise<{ total: number; count: number; nextCursor: string | null; items: V1PricingItem[] }> {
  const pricing = await listPublicPricing();
  const rows = filterUpdatedSince(applyV1Filters(pricing.models, f), f.updatedSince);
  // 展示名按 slug 分组与页面同一推导(modelDisplayName 看同组全行,跨厂商同型号同名)
  const groups = new Map<string, PublicModelRow[]>();
  for (const r of rows) {
    const slug = modelSlugOf(r);
    const g = groups.get(slug);
    if (g !== undefined) g.push(r);
    else groups.set(slug, [r]);
  }
  const items: V1PricingItem[] = [];
  for (const [slug, groupRows] of groups) {
    const displayName = modelDisplayName(slug, groupRows);
    for (const r of groupRows) items.push(serializePricingItem(r, displayName, siteUrl()));
  }
  const { page, nextCursor } = pageByCursor(items, f.cursor, V1_PAGE_LIMIT);
  return { total: items.length, count: page.length, nextCursor, items: page };
}

/** 单模型全量(每家渠道一条 quote;主报价=一手价优先,与维度页同规则) */
export async function getV1Model(
  slug: string,
): Promise<{ model: V1PricingItem; quotes: V1PricingItem[] } | null> {
  const page = await listModelPage(slug);
  if (page === null || page.rows.length === 0) return null;
  const items = page.rows.map((r) => serializePricingItem(r, page.displayName, siteUrl()));
  // 主报价与页面同一行(对象同引用,按下标取——多渠道同行 modelKey 可能重名,按键匹配会挑错)
  const primaryIdx = page.primary === null ? -1 : page.rows.indexOf(page.primary);
  const model = primaryIdx < 0 ? items[0]! : (items[primaryIdx] ?? items[0]!);
  return { model, quotes: items };
}

/** 指数序列 + 逐模型最新 ECI */
export interface V1IndexPoint {
  date: string;
  capability: number | null;
  velocity: number;
  acceleration: number;
  intelligence_index: number;
  event_count: number;
}

export interface V1EciRow {
  model: string;
  display_name: string;
  organization: string | null;
  country: string | null;
  accessibility_group: string | null;
  eci: number;
  ci_low: number | null;
  ci_high: number | null;
  eci_date: string;
}

export async function getV1Index(
  from: Date,
  to: Date,
): Promise<{ series: V1IndexPoint[]; models: V1EciRow[] }> {
  const [daily, eci] = await Promise.all([
    prisma.aiIndexDaily.findMany({
      where: { date: { gte: from, lte: to } },
      orderBy: { date: "asc" },
    }),
    prisma.aiIndexEciModel.findMany({ orderBy: { eci: "desc" } }),
  ]);
  return {
    series: daily.map((r) => ({
      date: r.date.toISOString().slice(0, 10),
      capability: r.capability,
      velocity: r.velocity,
      acceleration: r.acceleration,
      intelligence_index: r.intelligenceIndex,
      event_count: r.eventCount,
    })),
    models: eci.map((r) => ({
      model: r.model,
      display_name: r.displayName,
      organization: r.organization,
      country: r.country,
      accessibility_group: r.accessibilityGroup,
      eci: r.eci,
      ci_low: r.ciLow,
      ci_high: r.ciHigh,
      eci_date: r.eciDate.toISOString().slice(0, 10),
    })),
  };
}

/** meta:数据截至(牌价/指数/ECI)+ 许可 + 配额说明 */
export async function getV1Meta(): Promise<{
  version: string;
  pricing_as_of: string | null;
  index_as_of: string | null;
  eci_as_of: string | null;
  license: string;
  quota: number;
}> {
  const [{ listPublicPricing }, indexMax, eciMax] = await Promise.all([
    import("@/lib/pricing/read"),
    prisma.aiIndexDaily.findFirst({ orderBy: { date: "desc" }, select: { date: true } }),
    prisma.aiIndexEciModel.findFirst({ orderBy: { eciDate: "desc" }, select: { eciDate: true } }),
  ]);
  const pricing = await listPublicPricing();
  const indexAsOf = indexMax === null ? null : indexMax.date.toISOString().slice(0, 10);
  const eciAsOf = eciMax === null ? null : eciMax.eciDate.toISOString().slice(0, 10);
  return {
    // 数据版本 = 两个数据域截至日的合串(域内日更、跨域不齐;只增不改语义)
    version: `pricing:${pricing.modelsAsOf ?? "empty"};index:${indexAsOf ?? "empty"}`,
    pricing_as_of: pricing.modelsAsOf,
    index_as_of: indexAsOf,
    eci_as_of: eciAsOf,
    license: V1_LICENSE,
    quota: V1_DAILY_QUOTA,
  };
}
