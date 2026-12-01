/**
 * 牌价模型页 / 厂商页读侧(GEO 第 2 周批)。
 *
 * ⚠️ 本模块链 `@/lib/db` —— 只在服务端(RSC)引。
 *
 * 为什么复用 `/pricing/` 的整表读(listPublicPricing)而不是另写一条查询:
 * 事实卡的口径必须与牌价速查页/API **一字不差**(牌价红线),两处若各走一条
 * 取数路径,归一(per_1k → per_1m)与档位兜底解析就可能各算各的。牌价表当前
 * 数百行、一次整表读 + 档位批取,页面走 ISR(600s),代价可接受。
 *
 * 页面口径:
 * - **只外露 enabled 行**:与 `/pricing/` 一致(停用/待审不可见);
 * - **模型页认两种命中**:字典键命中(model_dict_key)优先,其次「原始模型键归一后
 *   等于 slug」(尚未归一进字典的存量行)——归一过渡期不让页 404;
 * - **主报价行**:一手价(official)优先,其次最低代表价——事实卡只讲一家,避免
 *   「1 元/秒」到底是哪家价的歧义;
 * - **substantial**:这页有没有「只有它才有」的数据表(完整档位 / 多家比价 /
 *   变更史)——薄页不进 sitemap,防 doorway page。
 */
import { postPath } from "@/lib/content/post-path";
import { prisma } from "@/lib/db";
import { prerenderSafe } from "@/lib/prerender-safe";

import { listPublicPriceChanges, type PublicPriceChange } from "./changes-read";
import { parseCreditNote } from "./credit-note";
import { normalizeModelKey } from "./normalize";
import { PROVIDER_SEEDS } from "./provider-registry";
import {
  effectiveModality,
  representativePrice,
  type PublicModelRow,
  type PublicPlanRow,
} from "./public";
import { listPublicPricing } from "./read";

/** 模型页/厂商页路径前缀与 slug 形态在 ./paths(纯函数,页面与 sitemap 共用) */
export { isPricingSlug, modelPagePath, providerPagePath } from "./paths";

/** 主报价行:一手价优先,其次最低代表价,再按厂商键定序(结果稳定) */
export function pickPrimaryQuote(rows: readonly PublicModelRow[]): PublicModelRow | null {
  const sorted = [...rows].sort((a, b) => {
    const ao = a.providerKind === "official" ? 0 : 1;
    const bo = b.providerKind === "official" ? 0 : 1;
    if (ao !== bo) return ao - bo;
    const ap = representativePrice(a);
    const bp = representativePrice(b);
    if (ap !== bp) {
      if (ap === null) return 1;
      if (bp === null) return -1;
      return ap - bp;
    }
    return (a.providerKey ?? a.vendor).localeCompare(b.providerKey ?? b.vendor);
  });
  return sorted[0] ?? null;
}

/** 模型页数据 */
export interface ModelPageData {
  slug: string;
  /** 模型展示名(字典展示名;过于机械时回退采集原文名) */
  displayName: string;
  modality: string | null;
  family: string | null;
  /** 该模型在各家的报价行 */
  rows: PublicModelRow[];
  /** 主报价行(事实卡用) */
  primary: PublicModelRow | null;
  /** 降价史(该模型) */
  changes: PublicPriceChange[];
  /** 同厂商的其它型号(最多 8 个) */
  siblings: PublicModelRow[];
  /** 相关原创文章(按型号词匹配标题) */
  relatedPosts: Array<{ id: string; title: string; path: string }>;
  /** 这页有没有「只有它才有」的数据表(薄页不进 sitemap) */
  substantial: boolean;
}

/** 匹配某模型的行:字典键命中优先,其次原始键归一后相等 */
function rowsOfModel(rows: readonly PublicModelRow[], slug: string): PublicModelRow[] {
  if (slug === "") return [];
  const dictHit = rows.filter((r) => r.modelDictKey === slug);
  if (dictHit.length > 0) return dictHit;
  return rows.filter((r) => r.modelDictKey === null && normalizeModelKey(r.modelKey) === slug);
}

/**
 * 模型展示名:字典展示名优先;它与 slug 同形(归一后的机械名)时改用采集原文名
 * (如「Kling 4.0」比「kling-4-0」更像一个实体名)。
 */
export function modelDisplayName(slug: string, rows: readonly PublicModelRow[]): string {
  const dictName = rows.find((r) => r.modelDisplayName !== null)?.modelDisplayName ?? null;
  if (dictName !== null && dictName !== slug) return dictName;
  // 采集原文名只在积分源的原注记里(格式见 ./credit-note);认不出就回落 slug
  for (const r of rows) {
    const original = parseCreditNote(r.note)?.model ?? null;
    if (original !== null && original !== slug) return original;
  }
  return slug;
}

/** 相关原创文章:标题含型号词(家族名或展示名)的已发布文章 */
async function listRelatedPosts(names: readonly string[]): Promise<ModelPageData["relatedPosts"]> {
  const words = [...new Set(names.map((n) => n.trim()).filter((n) => n.length >= 2))].slice(0, 3);
  if (words.length === 0) return [];
  return prerenderSafe("pricing.model.relatedPosts", [], async () => {
    const rows = await prisma.post.findMany({
      where: {
        status: "published",
        OR: words.map((w) => ({ title: { contains: w, mode: "insensitive" } })),
      },
      select: { id: true, slug: true, title: true },
      orderBy: { publishedAt: "desc" },
      take: 5,
    });
    return rows.map((p) => ({
      id: p.id.toString(),
      title: p.title,
      path: postPath(p.id, p.slug),
    }));
  });
}

/** 模型页读侧;slug 无对应 enabled 行 → null(404) */
export async function listModelPage(slug: string): Promise<ModelPageData | null> {
  const [pricing, changes] = await Promise.all([listPublicPricing(), listPublicPriceChanges()]);
  const rows = rowsOfModel(pricing.models, slug);
  if (rows.length === 0) return null;
  const primary = pickPrimaryQuote(rows);
  const rawKeys = new Set(rows.map((r) => r.modelKey));
  const modelChanges = changes.items.filter((c) => rawKeys.has(c.modelKey));
  const family = rows.find((r) => r.modelFamily !== null)?.modelFamily ?? null;
  const siblings =
    primary === null
      ? []
      : pricing.models
          .filter(
            (r) =>
              r.providerKey === primary.providerKey &&
              !rawKeys.has(r.modelKey) &&
              r.modelDictKey !== slug,
          )
          .slice(0, 8);
  const displayName = modelDisplayName(slug, rows);
  const relatedPosts = await listRelatedPosts(
    [family ?? "", displayName === slug ? "" : displayName].filter((n) => n !== ""),
  );
  const substantial =
    rows.some((r) => r.tiers.length > 0) || rows.length > 1 || modelChanges.length > 0;
  return {
    slug,
    displayName,
    modality: rows.find((r) => r.modality !== null)?.modality ?? effectiveModality(rows[0]!),
    family,
    rows,
    primary,
    changes: modelChanges,
    siblings,
    relatedPosts,
    substantial,
  };
}

/** 厂商页数据 */
export interface ProviderPageData {
  slug: string;
  /** 厂商展示名(厂商字典) */
  name: string;
  /** 来源类型:official 一手厂商 | aggregator 聚合挂牌 */
  sourceKind: string;
  region: string;
  homepageUrl: string | null;
  /** 该厂商的全部牌价行 */
  rows: PublicModelRow[];
  /** 该厂商的订阅套餐 */
  plans: PublicPlanRow[];
  /** 降价史(该厂商) */
  changes: PublicPriceChange[];
  /** 收录型号数(去重原始模型键) */
  modelCount: number;
  substantial: boolean;
}

/**
 * 全部可服务的模型页 slug(**不限实质页**)。
 *
 * 与 listModelPageSlugs 的差别:那一份是「进 sitemap 的清单」(只收有独有数据表的),
 * 这一份是「这个模型我们到底有没有」——agent 面判 404/命中用它:一个没有档位、
 * 只有一家的模型页照样是真实页面,拿 sitemap 清单去判会把它误报成 404。
 */
export async function listAllModelSlugs(): Promise<string[]> {
  const pricing = await listPublicPricing();
  const dictKeys = new Set<string>();
  for (const row of pricing.models) {
    if (row.modelDictKey !== null) dictKeys.add(row.modelDictKey);
  }
  const slugs = new Set<string>();
  for (const row of pricing.models) {
    if (row.modelDictKey !== null) {
      slugs.add(row.modelDictKey);
      continue;
    }
    const normalized = normalizeModelKey(row.modelKey);
    // 归一后为空(型号名全是中文/符号,归一只剩分隔符)→ 这行没有可用的模型页
    if (normalized === "") continue;
    // 未归一进字典的行:归一键已被字典占用时并入那个模型,否则自立一页
    if (!dictKeys.has(normalized)) slugs.add(normalized);
  }
  return [...slugs].sort();
}

/**
 * 进 sitemap 的模型页 slug 清单。
 *
 * 只收**有独有数据表**的模型(完整档位 / 多家比价 / 降价史)——一条数据都没有的
 * 模型页与 /pricing/ 的筛选态无异,那正是 doorway page(防判据只有这一条)。
 */
export async function listModelPageSlugs(): Promise<string[]> {
  const [pricing, changes] = await Promise.all([listPublicPricing(), listPublicPriceChanges()]);
  const changedKeys = new Set(changes.items.map((c) => c.modelKey));
  const out: string[] = [];
  for (const slug of await listAllModelSlugs()) {
    const rows = rowsOfModel(pricing.models, slug);
    if (rows.length === 0) continue;
    const hasChanges = rows.some((r) => changedKeys.has(r.modelKey));
    if (rows.some((r) => r.tiers.length > 0) || rows.length > 1 || hasChanges) out.push(slug);
  }
  return out.sort();
}

/** 进 sitemap 的厂商页 slug 清单(有 enabled 报价的厂商) */
export async function listProviderPageSlugs(): Promise<string[]> {
  const pricing = await listPublicPricing();
  const keys = new Set(
    pricing.models.map((r) => r.providerKey).filter((k): k is string => k !== null),
  );
  return PROVIDER_SEEDS.filter((s) => keys.has(s.key)).map((s) => s.key);
}

/** 厂商页读侧;slug 不在厂商字典 → null(404) */
export async function listProviderPage(slug: string): Promise<ProviderPageData | null> {
  const seed = PROVIDER_SEEDS.find((p) => p.key === slug);
  if (seed === undefined) return null;
  const [pricing, changes] = await Promise.all([listPublicPricing(), listPublicPriceChanges()]);
  const rows = pricing.models.filter((r) => r.providerKey === slug);
  if (rows.length === 0) return null;
  const vendors = new Set(rows.map((r) => r.vendor));
  const plans = pricing.plans.filter((p) => vendors.has(p.vendor));
  const rawKeys = new Set(rows.map((r) => r.modelKey));
  const providerChanges = changes.items.filter((c) => rawKeys.has(c.modelKey));
  return {
    slug,
    name: seed.name,
    sourceKind: seed.sourceKind,
    region: seed.region,
    homepageUrl: seed.homepageUrl,
    rows,
    plans,
    changes: providerChanges,
    modelCount: new Set(rows.map((r) => r.modelDictKey ?? r.modelKey)).size,
    substantial: true,
  };
}
