/**
 * 牌价域(model_pricing)检索源:仅 enabled 行(与 /pricing/ 公开读侧同口径)。
 *
 * - 词项 SQL 候选用最小列查询(where 含关系路径 model.* / provider.name,通用
 *   nestField 构造);行内容统一经 `listPublicModelRows` 取,与 /pricing/ 页面/
 *   API 共用同一份公开映射与单位归一(口径单一出处,不另写一套)。
 * - 命中摘要的价格措辞走 `facts.ts`(buildQuoteFacts/quotePriceText),与事实卡/
 *   引用串一字不差(牌价口径红线)。
 * - freeTier 字段声明展示名 `FREE_TIER_LABEL`:用户搜「免费额度」时 SQL 条件
 *   退化为「该字段有值」——不依赖上游文案字面包含「免费额度」。
 * - 语义层(entityType=pricing,entity_id=model_pricing.id)与 embedding 入库源
 *   同文件声明:覆盖「福利」这类无字面交集的口语近义词。
 */
import { Prisma } from "@prisma/client";

import { prisma } from "../../db";
import { FREE_TIER_LABEL, buildQuoteFacts, quotePriceText } from "../../pricing/facts";
import { modelRowPath } from "../../pricing/paths";
import { MODEL_CAT_OPTIONS, effectiveModality, type PublicModelRow } from "../../pricing/public";
import { listPublicModelRows } from "../../pricing/read";
import { joinCapped } from "../embedding";
import type { EmbedSourceSpec } from "../embedding-source";
import { CANDIDATE_LIMIT } from "../fuse-domain";
import { defineSearchSource } from "../search-source";
import type { PricingSearchHit } from "../search-view";

function pricingDateIso(row: PublicModelRow): string {
  return row.sourceCrawledAt ?? `${row.dataAsOf}T00:00:00+08:00`;
}

/** 命中摘要:厂商 + 价(口径与事实卡同源)+ 免费额度/完全免费 */
export function pricingSnippet(row: PublicModelRow): string {
  const facts = buildQuoteFacts(row);
  const price = quotePriceText(facts);
  const parts: string[] = [row.providerName ?? row.vendor];
  // token 双价本身已自明;非 token 单价格必须带基准口径句,不许裸报一个数当「起价」
  parts.push(facts.tokenPriced ? price : `${price}(${facts.basisText})`);
  if (row.freeTier !== null && row.freeTier.trim() !== "") {
    parts.push(`${FREE_TIER_LABEL}:${row.freeTier}`);
  } else if (row.isFree) {
    parts.push("完全免费");
  }
  return parts.join(" · ");
}

/** embedding 文本:模型名/厂商/用途分组/免费口径(含展示名)/价格口径/备注 */
export function buildPricingEmbedText(row: PublicModelRow): string {
  const free =
    row.freeTier !== null && row.freeTier.trim() !== ""
      ? `${FREE_TIER_LABEL}:${row.freeTier}`
      : row.isFree
        ? "完全免费"
        : "";
  const catLabel =
    row.modality === null
      ? ""
      : (MODEL_CAT_OPTIONS.find((o) => o.modalities?.includes(effectiveModality(row)))?.label ??
        "");
  return joinCapped([
    [row.modelDisplayName ?? "", row.modelKey, row.modelFamily ?? ""].filter(Boolean).join(" "),
    [row.providerName ?? "", row.vendor].filter(Boolean).join(" "),
    catLabel,
    free,
    pricingSnippet(row),
    row.note ?? "",
  ]);
}

export const pricingEmbedSource: EmbedSourceSpec = {
  entityType: "pricing",
  staleSql: (limit) => Prisma.sql`
    SELECT mp.id AS entity_id, mp.updated_at AS src_updated
      FROM model_pricing mp
      LEFT JOIN search_embedding e ON e.entity_type = 'pricing' AND e.entity_id = mp.id
     WHERE mp.status = 'enabled' AND (e.id IS NULL OR e.updated_at < mp.updated_at)
     ORDER BY mp.updated_at DESC LIMIT ${limit}`,
  cleanupSql: () => Prisma.sql`
    DELETE FROM search_embedding e
     WHERE e.entity_type = 'pricing'
       AND NOT EXISTS (
         SELECT 1 FROM model_pricing mp WHERE mp.id = e.entity_id AND mp.status = 'enabled')`,
  async fetchTexts(ids) {
    const idSet = new Set(ids.map((id) => id.toString()));
    const rows = (await listPublicModelRows()).filter((r) => idSet.has(r.id));
    return new Map(rows.map((r) => [BigInt(r.id), buildPricingEmbedText(r)]));
  },
};

export const pricingSource = defineSearchSource<PublicModelRow, PricingSearchHit>({
  domain: "pricing",
  label: "牌价",
  tagKey: "PRICING",
  moreHref: "/pricing/",
  moreLabel: "全部牌价 →",
  limit: 4,
  fields: [
    { path: "model.displayName" },
    { path: "model.modelKey" },
    { path: "modelKey" },
    { path: "model.family" },
    { path: "vendor" },
    { path: "provider.name" },
    { path: "freeTier", label: FREE_TIER_LABEL },
    { path: "note" },
  ],
  scope: () => ({ status: "enabled" }),
  async fetchAndCount(where) {
    const w = where as Prisma.ModelPricingWhereInput;
    const [keys, total] = await prisma.$transaction([
      prisma.modelPricing.findMany({
        where: w,
        select: { vendor: true, modelKey: true },
        orderBy: [{ region: "asc" }, { sortOrder: "asc" }, { vendor: "asc" }],
        take: CANDIDATE_LIMIT,
      }),
      prisma.modelPricing.count({ where: w }),
    ]);
    if (keys.length === 0) return [[], total];
    // 行内容统一走公开读侧(同一映射/归一/口径),按 (vendor, modelKey) 唯一键回连
    const publicRows = await listPublicModelRows();
    const byKey = new Map(publicRows.map((r) => [`${r.vendor} ${r.modelKey}`, r] as const));
    const rows: PublicModelRow[] = [];
    for (const k of keys) {
      const row = byKey.get(`${k.vendor} ${k.modelKey}`);
      if (row !== undefined) rows.push(row);
    }
    return [rows, total];
  },
  scoreFields: (row) => {
    const free =
      row.freeTier !== null && row.freeTier.trim() !== ""
        ? `${FREE_TIER_LABEL} ${row.freeTier}`
        : "";
    return {
      title: [row.modelDisplayName ?? "", row.modelKey, row.modelFamily ?? ""]
        .filter(Boolean)
        .join(" "),
      summary: [row.providerName ?? "", row.vendor, free].filter(Boolean).join(" "),
      body: row.note ?? "",
    };
  },
  rankFields: (row) => ({ id: row.id, dateIso: pricingDateIso(row) }),
  toHit: (row) => ({
    domain: "pricing",
    id: row.id,
    title: row.modelDisplayName ?? row.modelKey,
    snippet: pricingSnippet(row),
    href: modelRowPath(row),
    dateIso: pricingDateIso(row),
    hitPct: row.hitPct,
    vendor: row.vendor,
    providerName: row.providerName ?? row.vendor,
    freeTier: row.freeTier,
    isFree: row.isFree,
    contextWindow: row.contextWindow,
  }),
  semantic: {
    entityType: "pricing",
    async fetchRows(ids) {
      // 同公开口径(enabled + 公开映射);已下架/待审行自然缺位,不计入 total
      const idSet = new Set(ids.map((id) => id.toString()));
      return (await listPublicModelRows()).filter((r) => idSet.has(r.id));
    },
  },
});
