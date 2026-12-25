/**
 * 牌价模型页 / 厂商页的路径与 slug 形态(纯函数、零库依赖零 env)。
 *
 * 路径构造的唯一出口(同 CLAUDE.md「slug 构造/解析唯一出口」纪律):页面、
 * sitemap、llms.txt、结构化数据、站内检索都从这里取地址,不在各处手拼字符串。
 */
import { normalizeModelKey } from "./normalize";

/** 模型页路径前缀 */
export const PRICING_MODEL_BASE = "/pricing/model";
/** 厂商页路径前缀 */
export const PRICING_PROVIDER_BASE = "/pricing/provider";

/** 行 → 模型页 slug(与模型页/sitemap 同一推导:字典键优先,其次归一键) */
export function modelSlugOf(row: { modelKey: string; modelDictKey: string | null }): string {
  return row.modelDictKey ?? normalizeModelKey(row.modelKey);
}

/** 行的落地路径:有可用 slug 给模型页,slug 为空(纯中文/符号键)回落速查页 */
export function modelRowPath(row: { modelKey: string; modelDictKey: string | null }): string {
  const slug = modelSlugOf(row);
  return slug === "" ? "/pricing/" : modelPagePath(slug);
}

/** 模型页路径 */
export function modelPagePath(slug: string): string {
  return `${PRICING_MODEL_BASE}/${slug}/`;
}

/** 厂商页路径 */
export function providerPagePath(slug: string): string {
  return `${PRICING_PROVIDER_BASE}/${slug}/`;
}

/** slug 形态:小写字母数字与连字符(与 normalizeModelKey 同形) */
export function isPricingSlug(slug: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}
