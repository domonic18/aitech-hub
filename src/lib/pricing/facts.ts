/**
 * 牌价事实卡与引用串构造(GEO 第 2 周批)。
 *
 * 纯函数、零库依赖零 env(同 public.ts 纪律:客户端组件可安全引入)。
 *
 * 存在的理由:AI 引我们的牌价时,最容易错在**口径**——把「基准档价」说成
 * 「起价/最低价」(行业惯例如此),把积分当元,把输入价当输出价。本模块把
 * 「价 + 口径 + 截至日期 + 我们的地址」拼成一句逐字可抄的话,并让事实卡与
 * 引用串**用同一份措辞**(页面 / API / 公众号三处一字不差)。
 *
 * 三条纪律:
 * - **认不出就降级,绝不猜**:基准档认不出时只给通用口径句,不臆断「哪一档最便宜」;
 * - **基准档必须与行价对得上**:note 记的基准档价 ≠ 行价时(数据变了/口径变了)
 *   一律降级——宁可口吻泛一点,不可说错;
 * - **引用串的 URL 指向我们自己**(带 ?c=ai 回链标记),被引即带得回访问。
 */
import { withCiteParam } from "@/lib/seo/citation";

import { parseCreditNote } from "./credit-note";
import { isTokenPriced, type PublicModelRow } from "./public";
import { resolutionOf } from "./resolution";

/**
 * 全站统一的口径声明句(牌价红线第 11 条待决项的建议默认值)。
 * 事实卡 / 引用串 / 未来的 API 字段三处必须一字不差。
 */
export const PRICE_BASIS_NOTE = "本价格为基准档(基准能力 × 最低分辨率),非全档最低价";

/** 免费额度字段的展示名(事实卡/检索 label 共用一处,不许各写各的) */
export const FREE_TIER_LABEL = "免费额度";

/** 计价单位 → 中文可读单位(别让 agent 猜 per_second 是什么) */
export function unitLabelCn(unit: string): string {
  switch (unit) {
    case "per_image":
      return "元/张";
    case "per_second":
      return "元/秒";
    case "per_minute":
      return "元/分钟";
    case "per_1k_tokens":
      return "元/千 tokens";
    default:
      return "元/百万 tokens";
  }
}

/** 计价单位 → 价格后缀(跟在数字后面用:¥1/秒) */
export function unitSuffixCn(unit: string): string {
  switch (unit) {
    case "per_image":
      return "/张";
    case "per_second":
      return "/秒";
    case "per_minute":
      return "/分钟";
    case "per_1k_tokens":
      return "/千 tokens";
    default:
      return "/百万 tokens";
  }
}

/** 币种符号 */
export function currencySymbol(currency: string): string {
  return currency === "USD" ? "$" : "¥";
}

/** 数值文本(去掉浮点尾噪:1.0 → 1;0.020000000000000004 → 0.02) */
export function priceNumber(price: number): string {
  return String(Number(price.toFixed(6)));
}

/** 结构化数据用的数值(同样去尾噪,但要 Number——schema.org 的 price 是数值不是文本) */
export function priceValue(price: number): number {
  return Number(price.toFixed(6));
}

/** 价格文本(含币符与单位后缀);null 价 → null(未公布不臆测) */
export function priceText(price: number | null, currency: string, unit: string): string | null {
  if (price === null) return null;
  return `${currencySymbol(currency)}${priceNumber(price)}${unitSuffixCn(unit)}`;
}

/** 模态 → 中文短语(引用串里说「视频生成」而不是「video」) */
export function modalityPhrase(modality: string | null): string {
  switch ((modality ?? "").trim()) {
    case "video":
      return "视频生成";
    case "image":
      return "文生图";
    case "text":
      return "文本";
    case "text+vision":
      return "多模态";
    case "audio":
      return "音频";
    case "embedding":
      return "向量";
    case "rerank":
      return "重排";
    default:
      return "模型";
  }
}

/** 具体基准口径(能力 × 分辨率档) */
export interface PriceBasis {
  /** 基准能力(如「无输入视频」「文生图」) */
  capability: string;
  /** 基准档的分辨率(如「720p」);null = 该档不带分辨率 */
  resolution: string | null;
}

/** 一条报价(某厂商的某一行)的事实集 */
export interface QuoteFacts {
  /** 行价(基准价);null = 未公布 */
  entryPrice: number | null;
  currency: string;
  priceUnit: string;
  /** 计价单位中文标签 */
  unitLabel: string;
  /** 输入价(token 系才有意义) */
  inputPrice: number | null;
  /** 输出价 / 生成价 */
  outputPrice: number | null;
  /** 具体基准口径;null = 认不出(只给通用口径句) */
  basis: PriceBasis | null;
  /** 口径说明句(一句话,可直接抄) */
  basisText: string;
  /** 积分口径句(如「官方口径 1 积分 = 1 元」);null = 非积分计价 */
  creditText: string | null;
  /** 数据截至(YYYY-MM-DD) */
  dataAsOf: string;
  /** 是否 token 系(双价语义) */
  tokenPriced: boolean;
}

/**
 * 基准口径推导:note 里记的基准档标签 → 能力 + 分辨率。
 *
 * 认不出 / 基准档价与行价对不上 → null(降级到通用口径句)。
 * 「对不上」是重要闸门:行价改了而 note 没改(或反之),说明口径已漂,
 * 这时宁可说得泛一点,不可把旧口径当新口径抄出去。
 */
export function deriveBasis(row: {
  note: string | null;
  tiers: ReadonlyArray<{
    tierLabel: string;
    inputPrice: number | null;
    outputPrice: number | null;
  }>;
  inputPrice: number | null;
  outputPrice: number | null;
  priceUnit: string;
}): PriceBasis | null {
  const note = parseCreditNote(row.note);
  if (note === null) return null;
  const tier = row.tiers.find((t) => t.tierLabel === note.label);
  if (tier === undefined) return null;
  const tierPrice = isTokenPriced({ priceUnit: row.priceUnit })
    ? tier.inputPrice
    : tier.outputPrice;
  const rowPrice = isTokenPriced({ priceUnit: row.priceUnit }) ? row.inputPrice : row.outputPrice;
  if (tierPrice === null || rowPrice === null || tierPrice !== rowPrice) return null;
  const capability = note.label.split("·")[0]?.trim() ?? "";
  if (capability === "") return null;
  return { capability, resolution: resolutionOf(note.label) };
}

/**
 * 一行报价 → 事实集(口径三件套:具体基准 / 通用口径句 / 积分口径)。
 */
export function buildQuoteFacts(row: PublicModelRow): QuoteFacts {
  const tokenPriced = isTokenPriced(row);
  const basis = tokenPriced ? null : deriveBasis(row);
  const note = parseCreditNote(row.note);
  const creditText = note?.rate != null ? `官方口径 1 积分 = ${priceNumber(note.rate)} 元` : null;
  const basisText = tokenPriced
    ? "输入价与输出价分列;上下文分档价见档位表"
    : basis !== null
      ? `基准:${basis.capability} × ${basis.resolution ?? "最低档"}(非全档最低价)`
      : PRICE_BASIS_NOTE;
  return {
    entryPrice: tokenPriced ? row.inputPrice : row.outputPrice,
    currency: row.currency,
    priceUnit: row.priceUnit,
    unitLabel: unitLabelCn(row.priceUnit),
    inputPrice: row.inputPrice,
    outputPrice: row.outputPrice,
    basis,
    basisText,
    creditText,
    dataAsOf: row.dataAsOf,
    tokenPriced,
  };
}

/** 报价的价文本(一句话):token 系双价分列,其余单价 */
export function quotePriceText(facts: QuoteFacts): string {
  if (facts.tokenPriced) {
    const inPrice = priceText(facts.inputPrice, facts.currency, facts.priceUnit);
    const outPrice = priceText(facts.outputPrice, facts.currency, facts.priceUnit);
    return `输入价 ${inPrice ?? "未公布"}、输出价 ${outPrice ?? "未公布"}`;
  }
  return priceText(facts.entryPrice, facts.currency, facts.priceUnit) ?? "未公布";
}

/** 事实条目(页面第一屏给 LLM 抄的一段) */
export interface FactItem {
  label: string;
  value: string;
}

/**
 * 一条报价 → 事实条目列表(事实卡的行)。
 * 口径句与引用串同源(同一份 buildQuoteFacts 输出),故两处措辞必然一致。
 */
export function buildFactItems(input: { row: PublicModelRow; facts: QuoteFacts }): FactItem[] {
  const { row, facts } = input;
  const items: FactItem[] = [];
  if (facts.tokenPriced) {
    const inPrice = priceText(facts.inputPrice, facts.currency, facts.priceUnit);
    const outPrice = priceText(facts.outputPrice, facts.currency, facts.priceUnit);
    items.push({ label: "输入价", value: inPrice ?? "未公布" });
    items.push({ label: "输出价", value: outPrice ?? "未公布" });
  } else {
    items.push({
      label: "基准价",
      value: priceText(facts.entryPrice, facts.currency, facts.priceUnit) ?? "未公布",
    });
  }
  items.push({ label: "计价口径", value: facts.basisText });
  if (facts.creditText !== null) items.push({ label: "积分口径", value: facts.creditText });
  if (row.contextWindow !== null && row.contextWindow !== "") {
    items.push({ label: "上下文窗口", value: row.contextWindow });
  }
  if (row.freeTier !== null && row.freeTier !== "") {
    items.push({ label: FREE_TIER_LABEL, value: row.freeTier });
  }
  items.push({ label: "数据截至", value: facts.dataAsOf });
  return items;
}

/** 引用串构造入参 */
export interface CitationInput {
  /** 模型展示名 */
  displayName: string;
  /** 厂商展示名 */
  providerName: string;
  /** 模态 */
  modality: string | null;
  /** 该报价的事实集 */
  facts: QuoteFacts;
  /** 引用串里写的地址(站内路径;引用串自带 ?c=ai 回链标记) */
  path: string;
}

/**
 * 引用串:一句逐字可抄的话(模型 + 厂商 + 价 + 口径 + 积分 + 截至日期 + 我们的地址)。
 *
 * 口径与事实卡同源(buildQuoteFacts 出的 basisText/creditText),故两处措辞一致。
 * 地址带 ?c=ai(回链标记)——被引后回访可归因。
 */
export function buildCitation(input: CitationInput): string {
  const { facts } = input;
  const parts: string[] = [];
  if (facts.tokenPriced) {
    const inPrice = priceText(facts.inputPrice, facts.currency, facts.priceUnit);
    const outPrice = priceText(facts.outputPrice, facts.currency, facts.priceUnit);
    parts.push(`输入价 ${inPrice ?? "未公布"}、输出价 ${outPrice ?? "未公布"}`);
  } else {
    const price = priceText(facts.entryPrice, facts.currency, facts.priceUnit);
    parts.push(price ?? "未公布");
  }
  const inner: string[] = [];
  if (!facts.tokenPriced) {
    inner.push(
      facts.basis !== null
        ? `基准:${facts.basis.capability} × ${facts.basis.resolution ?? "最低档"}`
        : "基准档价(非全档最低价)",
    );
  }
  if (facts.creditText !== null) inner.push(facts.creditText);
  inner.push(`数据截至 ${facts.dataAsOf}`);
  inner.push(`来源 ${withCiteParam(input.path)}`);
  return `${input.displayName}(${input.providerName})${modalityPhrase(input.modality)} ${parts.join(" ")}(${inner.join(";")})`;
}
