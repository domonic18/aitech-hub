/**
 * /api/v1 数据面的字段契约(GEO 第 4 周批,plan §5.3):行 → 对外 JSON。
 *
 * 两个决定成败的字段:
 * - **price_basis / is_entry_price**:我们的口径是「基准档价(基准能力 × 最低分辨率)」,
 *   行业惯例爱抄「起价/最低价」——每条记录带人话口径句(与页面事实卡**同源**
 *   buildQuoteFacts,措辞必然一致)+ basis_is_floor(基准档是否恰为全档最低价,
 *   判「最低价」说法对不对就靠它);
 * - **citation**:预渲染的逐字可抄引用串(与模型页同一 buildCitation),agent 抄走即对。
 *
 * 可核验性四件套:license + data_as_of + source_crawled_at + source_url。
 * 纯函数、零 IO;货币/单位口径与 /pricing/ 完全一致(token 系一律每百万 tokens)。
 */
import { parseCreditNote } from "@/lib/pricing/credit-note";
import { buildCitation, buildQuoteFacts, unitLabelCn, type QuoteFacts } from "@/lib/pricing/facts";
import { normalizeModelKey } from "@/lib/pricing/normalize";
import { modelPagePath } from "@/lib/pricing/paths";
import {
  effectiveModality,
  isTokenPriced,
  type PublicModelRow,
  type PublicTierRow,
} from "@/lib/pricing/public";

/** 数据许可(对外 JSON 与 /api/v1/meta 同源) */
export const V1_LICENSE = "CC BY 4.0";

/** 行 → 页面 slug(与模型页/sitemap 同一推导:字典键优先,其次归一键) */
export function modelSlugOf(row: Pick<PublicModelRow, "modelKey" | "modelDictKey">): string {
  return row.modelDictKey ?? normalizeModelKey(row.modelKey);
}

/**
 * 行的引用地址:有可用模型页给模型页;型号名归一后为空(纯中文/符号键,页面侧
 * 同样不建页)回落 /pricing/ 速查页——行价数据照样出,引用串照样可抄,不指向 404。
 */
function citePathOf(slug: string): string {
  return slug === "" ? "/pricing/" : modelPagePath(slug);
}

/** 档位的对外形状(档位参数拆成结构化字段,agent 不用解析标签) */
export interface V1Tier {
  label: string;
  /** 档位价(token 行=输入价,其余=生成价;与行 entry_price 同口径) */
  price: number | null;
  /** 中文可读单位(元/百万 tokens、元/秒…) */
  unit_label: string;
  currency: string;
  input_price: number | null;
  output_price: number | null;
  cache_price: number | null;
  /** 档位参数;null=未解析/无参数档 */
  params: {
    resolution: string | null;
    has_audio: boolean | null;
    duration_sec: number | null;
    fps: number | null;
  } | null;
}

function serializeTier(t: PublicTierRow): V1Tier {
  const price = isTokenPriced({ priceUnit: t.unit }) ? t.inputPrice : t.outputPrice;
  return {
    label: t.tierLabel,
    price,
    unit_label: unitLabelCn(t.unit),
    currency: t.currency,
    input_price: t.inputPrice,
    output_price: t.outputPrice,
    cache_price: t.cachePrice,
    params:
      t.params === null
        ? null
        : {
            resolution: t.params.resolution,
            has_audio: t.params.hasAudio,
            duration_sec: t.params.durationSec,
            fps: t.params.fps,
          },
  };
}

/** 单条牌价记录的对外形状(plan §5.3 字段契约) */
export interface V1PricingItem {
  model_key: string;
  /** 页面 slug(维度页地址用;与 model_key 可能不同——跨厂商归一的字典键) */
  slug: string;
  display_name: string;
  provider_key: string | null;
  provider_name: string;
  /** official 一手厂商 | aggregator 聚合平台挂牌价;null=未归一 */
  provider_kind: string | null;
  /** 渠道原始商名(聚合源与 provider_name 可能不同) */
  vendor: string;
  modality: string;
  price_unit: string;
  /** 中文可读单位 */
  unit_label: string;
  currency: string;
  /** 基准档价(token 行=输入价;非 token 行=生成价) */
  entry_price: number | null;
  /** token 系双价 */
  input_price: number | null;
  output_price: number | null;
  /** 口径人话(与页面事实卡一字不差,AI 会原样抄) */
  price_basis: string;
  /** 恒 true:行价是基准档价(红线),不是全档最低价的宣称 */
  is_entry_price: boolean;
  /** 基准档是否恰为全档最低价(答案说「最低价」对不对就看它) */
  basis_is_floor: boolean;
  tiers: V1Tier[];
  /** 积分口径(元/积分);null=非积分计价 */
  credit_rate: { cny_per_credit: number } | null;
  /** 积分口径人话(与事实卡同源);null=非积分计价 */
  credit_text: string | null;
  free_tier: string | null;
  is_free: boolean;
  context_window: string | null;
  data_as_of: string;
  source_url: string;
  source_crawled_at: string | null;
  license: string;
  /** 逐字可抄引用串(与模型页同源 buildCitation,带 ?c=ai 回链) */
  citation: string;
  /** 维度页绝对地址 */
  page_url: string;
}

/** 基准档是不是全档最低价(token 行恒 true——双价无「档比行低」的歧义) */
function basisIsFloor(facts: QuoteFacts, tiers: V1Tier[]): boolean {
  if (facts.tokenPriced) return true;
  const tierPrices = tiers.map((t) => t.price).filter((v): v is number => v !== null);
  if (tierPrices.length === 0) return true;
  return Math.min(...tierPrices) >= (facts.entryPrice ?? Number.POSITIVE_INFINITY);
}

/** 行 → 对外 JSON。displayName 由调用方按 `modelDisplayName(slug, rows)` 给出
 * (与页面同一推导),保证引用串与页面**一字不差**;siteUrl 传站点绝对地址基准,
 * citation/page_url 写绝对地址——被抄走后要能直接当来源用。 */
export function serializePricingItem(
  row: PublicModelRow,
  displayName: string,
  siteUrl: string,
): V1PricingItem {
  const facts = buildQuoteFacts(row);
  const slug = modelSlugOf(row);
  const tiers = row.tiers.map(serializeTier);
  const path = `${siteUrl}${citePathOf(slug)}`;
  const providerName = row.providerName ?? row.vendor;
  const citation = buildCitation({
    displayName,
    providerName,
    modality: row.modality,
    facts,
    path,
  });
  const note = parseCreditNote(row.note);
  return {
    model_key: row.modelKey,
    slug,
    display_name: displayName,
    provider_key: row.providerKey,
    provider_name: providerName,
    provider_kind: row.providerKind,
    vendor: row.vendor,
    modality: effectiveModality(row),
    price_unit: row.priceUnit,
    unit_label: unitLabelCn(row.priceUnit),
    currency: row.currency,
    entry_price: facts.entryPrice,
    input_price: row.inputPrice,
    output_price: row.outputPrice,
    price_basis: facts.basisText,
    is_entry_price: true,
    basis_is_floor: basisIsFloor(facts, tiers),
    tiers,
    credit_rate: note?.rate != null ? { cny_per_credit: note.rate } : null,
    credit_text: facts.creditText,
    free_tier: row.freeTier,
    is_free: row.isFree,
    context_window: row.contextWindow,
    data_as_of: row.dataAsOf,
    source_url: row.sourceUrl,
    source_crawled_at: row.sourceCrawledAt ?? null,
    license: V1_LICENSE,
    citation,
    page_url: path,
  };
}
