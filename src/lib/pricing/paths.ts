/**
 * 牌价模型页 / 厂商页的路径与 slug 形态(纯函数、零库依赖零 env)。
 *
 * 路径构造的唯一出口(同 CLAUDE.md「slug 构造/解析唯一出口」纪律):页面、
 * sitemap、llms.txt、结构化数据都从这里取地址,不在各处手拼字符串。
 */

/** 模型页路径前缀 */
export const PRICING_MODEL_BASE = "/pricing/model";
/** 厂商页路径前缀 */
export const PRICING_PROVIDER_BASE = "/pricing/provider";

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
