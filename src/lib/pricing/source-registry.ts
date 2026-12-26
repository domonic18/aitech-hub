/**
 * 牌价渠道注册表·代码侧真相源(M56 批B;2026-10-29 验收反馈:渠道统一并入
 * 采集渠道 crawl_source 体系维护):
 * - 解析器/取数器/默认 URL 按 key 注册在本文件(改解析逻辑才发版);
 * - 渠道行落 crawl_source(type=pricing,config.pricingKey 路由),URL/启停/
 *   采集周期(crawlIntervalMin,默认周级)在 数据中心·源管理·采集渠道 后台
 *   可调零发版,与文字渠道同一套调度(tick 扫 due)/健康度/台账;
 * - 渲染白名单 RENDER_ALLOWED_HOSTS 为渲染侧 host 兜底闸(compose 层),
 *   与本表 host 集合的同步关系见 compose 注释(新 host 渠道接入时两处同步)。
 * 失败语义:单源失败抛错 → crawlSource 通用 catch 记 consecutiveFails/健康度;
 * 本模块在抛错前先把该源旧数据按 sourceUrl 打「待复核」标(不静默腐烂)。
 * 快照档案(2026-10-29):每次采集由 SourceCapture 把取数原文(+整页截图)在
 * 解析之前落私有桶,crawl_snapshot 记结论;后台 数据中心·源管理 渠道行「快照」
 * 可回溯(页面改版当天,失败的原文恰恰是唯一证据)。
 */
import { prisma } from "@/lib/db";
import { logInfo } from "@/lib/logger";

import { PRICING_CRAWL_INTERVAL_MIN, PRICING_MODEL_CRAWL_INTERVAL_MIN } from "../collect/constants";
import { classifyCrawlError } from "../collect/crawl-errors";
import { diagnoseDrift } from "../collect/drift-diagnosis";
import { SourceCapture, type SnapshotSink } from "../collect/snapshot-capture";
import {
  DEEPSEEK_PRICING_URL,
  MOONSHOT_PRICING_URL,
  crawlModelSource,
  parseDeepseek,
  parseMoonshot,
  type ModelPrefillRow,
} from "./crawlers";
import {
  markMissingModelsStale,
  markModelSourceStale,
  persistModelRows,
  PRICING_TOMBSTONE_STALE_MS,
} from "./model-persist";
import { BAILIAN_MODEL_PRICING_URL, parseBailianModels } from "./model-sources/bailian";
import { CYSUO_MARKET_URL, fetchCiyuansuo } from "./model-sources/baidu-ciyuansuo";
import { parseSiliconflow, SILICONFLOW_PRICING_URL } from "./model-sources/siliconflow";
import { applyArkContexts, fetchArkContextMap } from "./model-sources/ark-context";
import {
  fetchVolcengineArk,
  parseVolcengineArk,
  VOLCENGINE_ARK_PRICING_URL,
} from "./model-sources/volcengine";
import {
  applyTencentContexts,
  fetchTencentContextMap,
  parseTencentHunyuan,
  TENCENT_HUNYUAN_URL,
} from "./model-sources/tencent";
import {
  fetchKlingCreditRates,
  fetchKlingPricing,
  KLING_IMAGE_PRICING_URL,
  KLING_VIDEO_PRICING_URL,
} from "./model-sources/kling-shared";
import { parseKlingVideoPricing } from "./model-sources/kling";
import { parseKlingImagePricing } from "./model-sources/kling-image";
import { fetchViduPricing, parseViduPricing, VIDU_PRICING_URL } from "./model-sources/vidu";
import {
  BAILIAN_TOKEN_URL,
  fetchBailianPage,
  fetchGlmCoding,
  fetchKimiMember,
  fetchMiniMaxMember,
  fetchTencentTokenPlan,
  fetchXiaomiToken,
  GLM_CODING_URL,
  KIMI_MEMBER_URL,
  markPlanSourceStale,
  MINIMAX_MPLAN_URL,
  parseBailianToken,
  parseGlmCoding,
  parseKimiCoding,
  parseMiniMaxCoding,
  parseTencentTokenPlan,
  parseXiaomiToken,
  persistPlanRows,
  type PlanPrefillRow,
  TENCENT_TOKENPLAN_URL,
  XIAOMI_TOKEN_URL,
} from "./plan-sources";

type AnyRow = ModelPrefillRow | PlanPrefillRow;

/** 取数上下文:now 供 dataAsOf/注记;sink 为快照回调(原文落档,编排层注入) */
export interface SourceContext {
  now: Date;
  sink: SnapshotSink;
}

export interface SourceDef {
  key: string;
  target: "model" | "plan";
  kind: "static" | "rendered";
  label: string;
  vendor: string;
  /**
   * 厂商归一键(与行侧 provider 字典 / 采集器落行的 providerKey 同一空间):
   * 存量未落 provenance 的行↔源推断键(聚合源一源产多 vendor 行靠它连源);
   * 新落库行归属以行上 source_key(= def.key)为准,见 source-resolve.ts。
   */
  providerKey: string;
  defaultUrl: string;
  sortOrder: number;
  /** 取数+解析(URL 由 DB 行传入,后台可调零发版);抛错=源失败 */
  run: (url: string, ctx: SourceContext) => Promise<AnyRow[]>;
}

export const SOURCE_DEFS: SourceDef[] = [
  {
    key: "deepseek",
    target: "model",
    kind: "static",
    label: "DeepSeek 模型牌价",
    vendor: "DeepSeek 深度求索",
    providerKey: "deepseek",
    defaultUrl: DEEPSEEK_PRICING_URL,
    sortOrder: 1,
    run: async (url, { now, sink }) => {
      // crawlModelSource 自吞取数失败 → 此处转抛(编排层统一捕获记源失败)
      const r = await crawlModelSource(
        "static",
        url,
        (h, u, n) => parseDeepseek(h, u, n),
        now,
        sink,
      );
      if (!r.ok) throw new Error(r.error ?? "deepseek 源失败");
      return r.rows;
    },
  },
  {
    key: "moonshot",
    target: "model",
    kind: "static",
    label: "Kimi 模型牌价",
    vendor: "月之暗面 Moonshot",
    providerKey: "moonshot",
    defaultUrl: MOONSHOT_PRICING_URL,
    sortOrder: 2,
    run: async (url, { now, sink }) => {
      const r = await crawlModelSource(
        "static",
        url,
        (h, u, n) => parseMoonshot(h, u, n),
        now,
        sink,
      );
      if (!r.ok) throw new Error(r.error ?? "moonshot 源失败");
      return r.rows;
    },
  },
  {
    key: "siliconflow-model",
    target: "model",
    kind: "static",
    label: "硅基流动 模型牌价",
    vendor: "硅基流动 SiliconFlow",
    providerKey: "siliconflow",
    defaultUrl: SILICONFLOW_PRICING_URL,
    sortOrder: 3,
    run: async (url, { now, sink }) => {
      const r = await crawlModelSource(
        "static",
        url,
        (h, u, n) => parseSiliconflow(h, u, n),
        now,
        sink,
      );
      if (!r.ok) throw new Error(r.error ?? "siliconflow 源失败");
      return r.rows;
    },
  },
  {
    key: "tencent-hunyuan",
    target: "model",
    kind: "static",
    label: "腾讯云混元 模型牌价",
    vendor: "腾讯云",
    providerKey: "tencent-cloud",
    defaultUrl: TENCENT_HUNYUAN_URL,
    sortOrder: 4,
    run: async (url, { now, sink }) => {
      const r = await crawlModelSource(
        "static",
        url,
        (h, u, n) => parseTencentHunyuan(h, u, n),
        now,
        sink,
      );
      if (!r.ok) throw new Error(r.error ?? "tencent hunyuan 源失败");
      // 上下文出处是伴生页(TokenHub 模型列表):TokenHub 价格表不带上下文档位。
      // 伴生页失败不连坐主源(价照落,上下文留空显示「—」),日志在伴生页侧记。
      return applyTencentContexts(r.rows, await fetchTencentContextMap(sink));
    },
  },
  {
    key: "bailian-model",
    target: "model",
    kind: "static",
    label: "阿里云百炼 模型牌价",
    vendor: "阿里云百炼",
    providerKey: "aliyun-bailian",
    defaultUrl: BAILIAN_MODEL_PRICING_URL,
    sortOrder: 5,
    run: async (url, { now, sink }) => {
      const r = await crawlModelSource(
        "static",
        url,
        (h, u, n) => parseBailianModels(h, u, n),
        now,
        sink,
      );
      if (!r.ok) throw new Error(r.error ?? "bailian 源失败");
      return r.rows;
    },
  },
  {
    key: "volcengine-ark",
    target: "model",
    kind: "rendered",
    label: "火山引擎方舟 模型牌价",
    vendor: "火山引擎方舟",
    providerKey: "volcengine-ark",
    defaultUrl: VOLCENGINE_ARK_PRICING_URL,
    sortOrder: 6,
    run: async (url, { now, sink }) => {
      const rows = parseVolcengineArk(await fetchVolcengineArk(url, sink), url, now);
      // 上下文出处是伴生页(模型列表):牌价表只给价与输入长度阶梯。
      // 伴生页失败不连坐主源(价照落,上下文留空显示「—」),日志在伴生页侧记。
      return applyArkContexts(rows, await fetchArkContextMap(sink));
    },
  },
  {
    // 聚合平台挂牌价(M74 批B4):每供应方一行(vendor=词元所·<供应方>),
    // providerKey=baidu-ciyuansuo(sourceKind=aggregator,前台「聚合挂牌」标注与
    // 来源类型筛选即用它);详情见 model-sources/baidu-ciyuansuo.ts 头注(合规口径)
    key: "baidu-ciyuansuo",
    target: "model",
    kind: "rendered",
    label: "百度词元所 聚合报价",
    vendor: "百度词元所",
    providerKey: "baidu-ciyuansuo",
    defaultUrl: CYSUO_MARKET_URL,
    sortOrder: 7,
    run: async (url, { now, sink }) => fetchCiyuansuo(url, sink, now),
  },
  {
    // 可灵视频牌价(M81):官方 API 定价文档站(SPA,静态 HTML 是空壳)走渲染通道;
    // 页面按积分报价,积分单价取伴生页官方口径(1 元/积分,取不到回落常量)
    key: "kling-video",
    target: "model",
    kind: "rendered",
    label: "快手可灵 视频牌价",
    vendor: "快手可灵",
    providerKey: "kuaishou-kling",
    defaultUrl: KLING_VIDEO_PRICING_URL,
    sortOrder: 8,
    run: async (url, { now, sink }) => {
      const rates = await fetchKlingCreditRates(sink);
      return parseKlingVideoPricing(await fetchKlingPricing(url, sink), url, now, rates.video);
    },
  },
  {
    // 可灵图片牌价(M81):与视频同一套口径,积分单价不同(图片 0.025 元/积分)
    key: "kling-image",
    target: "model",
    kind: "rendered",
    label: "快手可灵 图片牌价",
    vendor: "快手可灵",
    providerKey: "kuaishou-kling",
    defaultUrl: KLING_IMAGE_PRICING_URL,
    sortOrder: 9,
    run: async (url, { now, sink }) => {
      const rates = await fetchKlingCreditRates(sink);
      return parseKlingImagePricing(await fetchKlingPricing(url, sink), url, now, rates.image);
    },
  },
  {
    // 生数 Vidu 牌价(M81):官方定价文档站(RSC 分片表,静态 HTML 对不上)走渲染通道;
    // 价按积分给,按页面自述的积分单价(1 积分 = 0.03125 元)折算
    key: "vidu",
    target: "model",
    kind: "rendered",
    label: "生数科技 Vidu 牌价",
    vendor: "生数科技 Vidu",
    providerKey: "shengshu-vidu",
    defaultUrl: VIDU_PRICING_URL,
    sortOrder: 10,
    run: async (url, { now, sink }) =>
      parseViduPricing(await fetchViduPricing(url, sink), url, now),
  },
  {
    key: "kimi-membership",
    target: "plan",
    kind: "rendered",
    label: "Kimi 会员套餐",
    vendor: "月之暗面 Kimi",
    providerKey: "moonshot",
    defaultUrl: KIMI_MEMBER_URL,
    sortOrder: 3,
    run: async (url, { now, sink }) => parseKimiCoding(await fetchKimiMember(url, sink), url, now),
  },
  {
    key: "minimax-mplan",
    target: "plan",
    kind: "rendered",
    label: "MiniMax M Plan 套餐",
    vendor: "MiniMax 稀宇科技",
    providerKey: "minimax",
    defaultUrl: MINIMAX_MPLAN_URL,
    sortOrder: 5,
    run: async (url, { now, sink }) =>
      parseMiniMaxCoding(await fetchMiniMaxMember(url, sink), url, now),
  },
  {
    key: "tencent-tokenplan",
    target: "plan",
    kind: "static",
    label: "腾讯云 Token Plan 套餐",
    vendor: "腾讯云",
    providerKey: "tencent-cloud",
    defaultUrl: TENCENT_TOKENPLAN_URL,
    sortOrder: 7,
    run: async (url, { now, sink }) =>
      parseTencentTokenPlan(await fetchTencentTokenPlan(url, sink), url, now),
  },
  {
    key: "xiaomi-mimo",
    target: "plan",
    kind: "rendered",
    label: "小米 MiMo Token Plan",
    vendor: "小米 MiMo",
    providerKey: "xiaomi-mimo",
    defaultUrl: XIAOMI_TOKEN_URL,
    sortOrder: 6,
    run: async (url, { now, sink }) =>
      parseXiaomiToken(await fetchXiaomiToken(url, sink), url, now),
  },
  {
    key: "bailian-token",
    target: "plan",
    kind: "rendered",
    label: "阿里云百炼 Token Plan",
    vendor: "阿里云百炼",
    providerKey: "aliyun-bailian",
    defaultUrl: BAILIAN_TOKEN_URL,
    sortOrder: 9,
    run: async (url, { now, sink }) =>
      parseBailianToken(await fetchBailianPage(url, sink), url, now),
  },
  {
    key: "glm-coding",
    target: "plan",
    kind: "rendered",
    label: "GLM Coding 套餐",
    vendor: "智谱 AI · BigModel",
    providerKey: "zhipu-bigmodel",
    defaultUrl: GLM_CODING_URL,
    sortOrder: 8,
    run: async (url, { now, sink }) => parseGlmCoding(await fetchGlmCoding(url, sink), url, now),
  },
];

export interface PricingSourceCrawlResult {
  ok: boolean;
  /** 解析出的模型行+套餐行总数(供 crawlSource 台账 fetched) */
  fetched: number;
  error?: string;
}

/** 单牌价渠道爬取(crawlSource type=pricing 分发入口):
 * config.pricingKey → def → 取数(原文快照落档)+解析+按 target 落库三规则;
 * 失败先打该源旧数据「待复核」标再抛错(crawlSource 通用 catch 记健康度)。 */
export async function runPricingSourceCrawl(
  source: { id: number; url: string; config: unknown },
  now: Date = new Date(),
): Promise<PricingSourceCrawlResult> {
  const key =
    typeof source.config === "object" && source.config !== null && "pricingKey" in source.config
      ? String((source.config as Record<string, unknown>).pricingKey)
      : "";
  const def = SOURCE_DEFS.find((d) => d.key === key);
  if (def === undefined) {
    throw new Error(`pricing 渠道 key=${key || "(空)"} 无注册解析器(config.pricingKey)`);
  }
  const capture = new SourceCapture(source.id, source.url);
  // 快照原文留一份在内存:解析类失败时附漂移诊断(vs 上次成功快照),只读不回写
  const raws = new Map<string, string>();
  try {
    const rows = await def.run(source.url, {
      now,
      sink: (draft) => {
        raws.set(draft.tab, draft.html);
        return capture.capture(draft);
      },
    });
    const modelRows = rows.filter((r): r is ModelPrefillRow => "modelKey" in r);
    const planRows = rows.filter((r): r is PlanPrefillRow => "planName" in r);
    const modelTally = await persistModelRows(modelRows, { sourceKey: def.key, now });
    const planTally = await persistPlanRows(planRows, { sourceKey: def.key });
    // 墓碑(M74 批B):模型面采集成功且本次有行 → 本源多轮未出现的行停用
    // (源失败/解析空不跑,否则整源会被误杀;失败路径另有「待复核」打标)
    let tombstoned = 0;
    if (modelRows.length > 0) {
      tombstoned = await markMissingModelsStale(
        source.url,
        now,
        PRICING_TOMBSTONE_STALE_MS,
        def.key,
      );
    }
    // 落库台账入日志:untouched=因人工定稿(is_pinned)未覆盖的行数——
    // 此前 tally 被丢弃,「采集成功但价格没变」在日志里看不出来(M73)
    logInfo("pricing.curated_persisted", {
      source: source.url,
      model: modelTally,
      plan: planTally,
      tombstoned,
    });
    await capture.finish(rows.length === 0 ? "empty" : "success", rows.length);
    return { ok: true, fetched: rows.length };
  } catch (e) {
    const marked =
      (await markModelSourceStale(source.url, now, def.key)) +
      (await markPlanSourceStale(source.url, now, def.key));
    const original = e instanceof Error ? e.message : String(e);
    // 改版类失败附漂移诊断(最后一份已落盘原文 vs 上次成功快照)
    const lastTab = [...raws.keys()].at(-1);
    const lastHtml = lastTab === undefined ? undefined : raws.get(lastTab);
    const drift =
      lastTab !== undefined && lastHtml !== undefined && classifyCrawlError(e) === "parse-drift"
        ? await diagnoseDrift(source.id, lastTab, lastHtml)
        : null;
    const message = `${original}${drift === null ? "" : `;${drift}`};已标待复核 ${marked} 行`;
    await capture.finish("failed", null, message);
    // cause 保留原始错误:上游 crawlSource 沿链分类(瞬态/改版/站点拒绝),不靠文案猜
    throw new Error(message, { cause: e });
  }
}

/** 已退役的渠道默认 URL → 新默认(2026-10-29 MiniMax 切国内版 www.minimax.cn)。
 * 只改写「仍是旧默认值」的行;后台改过的 URL 一律不动(URL 归后台所有的纪律不破),
 * 故可随 worker 启动幂等重放。 */
const RETIRED_DEFAULT_URLS: Record<string, string> = {
  "https://www.minimax.io/m-plan": MINIMAX_MPLAN_URL,
  // 百炼 Token Plan:2026-11 概览页改版为文档中枢,价格表挪到个人版子页
  // (存量行按旧 URL 迁移,零发版)
  "https://help.aliyun.com/zh/model-studio/token-plan-overview": BAILIAN_TOKEN_URL,
  // 腾讯混元:2026-12-22 原刊例价文档 1729/97731 改为 TokenHub 计费方式说明,
  // 真实牌价迁至 TokenHub 模型价格页(1823/130055)
  "https://cloud.tencent.com/document/product/1729/97731": TENCENT_HUNYUAN_URL,
};

/** 渠道种子幂等(crawl_source 只补缺不改值):url/启停/周期归后台所有
 * (数据中心·源管理·采集渠道维护);config.pricingKey 路由代码侧解析器。 */
export async function syncPricingChannels(): Promise<number> {
  let created = 0;
  for (const def of SOURCE_DEFS) {
    const name = `pricing:${def.key}`;
    const r = await prisma.crawlSource.upsert({
      where: { name },
      update: {},
      create: {
        name,
        type: "pricing",
        url: def.defaultUrl,
        // 模型面日级(按量价常调价)/ 套餐面周级(官方牌价页礼貌采集;源管理可调)
        crawlIntervalMin:
          def.target === "model" ? PRICING_MODEL_CRAWL_INTERVAL_MIN : PRICING_CRAWL_INTERVAL_MIN,
        enabled: true,
        config: { pricingKey: def.key },
        remark: def.label,
      },
      select: { id: true },
    });
    if (r !== null) created += 1;
  }
  for (const [oldUrl, newUrl] of Object.entries(RETIRED_DEFAULT_URLS)) {
    await prisma.crawlSource.updateMany({
      where: { type: "pricing", url: oldUrl },
      data: { url: newUrl },
    });
  }
  // 已撤除渠道收尾(2026-10-29 百炼 Coding Plan 撤除):注册表里没有的 pricing 渠道行
  // 每次调度必抛「无注册解析器」,不停用会在健康度/台账上永久刷红。只关 enabled 不删行
  // ——渠道台账与历史快照仍可回溯;随 worker 启动幂等重放。
  await prisma.crawlSource.updateMany({
    where: {
      type: "pricing",
      enabled: true,
      NOT: { name: { in: SOURCE_DEFS.map((d) => `pricing:${d.key}`) } },
    },
    data: { enabled: false },
  });
  return created;
}
