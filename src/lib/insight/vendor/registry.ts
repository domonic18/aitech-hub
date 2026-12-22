/**
 * 厂商动态源注册表·代码侧真相源(M58 批②,data-expansion-plan §5.1):
 * - 发现链/解析器/默认 URL 按 key 注册在本文件(改解析逻辑才发版);
 * - 渠道行落 crawl_source(type=vendor,config.vendorKey 路由),URL/启停/
 *   采集周期(默认半日)在 数据中心·源管理·采集渠道 后台可调零发版,
 *   与文字/牌价渠道同一套调度(tick 扫 due)/健康度/快照台账;
 * - 条目**不进电报流**:抓取后入事件抽取队列,抽取产物落 insight_entity_event 并
 *   按 dedupeKey 作为 refId 入洞察信号池(source=vendor-<key>)。
 *
 * 发现链(2026-12-22 采集层鲁棒性 L2/L3,学搜索引擎「多通道发现、任一独立可用」):
 * 每源一组**有序策略**,逐条尝试到产出 ≥1 条即止——专用解析器在前(精度:
 * 日期/摘要),机器可读通道(sitemap)与通用文章链接抽取在后(存在性:页面改版
 * 只要文章链接还在就兜得住)。命中非首选策略=降级成功,记日志/快照 tab 可见,
 * **不计源失败**(kimi #359 / deepseek #346:「对方一改版我们就瘫痪」的根治)。
 * 全链失败才抛:全瞬态 → 原样上抛(网络抖动等自愈);否则 ParseDriftError
 * (交漂移诊断,带各通道失败原因)。
 *
 * 首批六家(2026-10-30 真机探报告):OpenAI/Google AI/Qwen 有官方 RSS;
 * Anthropic/Kimi 列表页为服务端渲染(静态 HTML 可解析,未启 headless);
 * DeepSeek news 页为 Docusaurus SPA,取静态 sitemap(日期编码在 slug)。
 * Google DeepMind 无独立可达 feed,取 Google 官方 AI 分类 feed(含 DeepMind
 * 公告),vendor 记 Google——不凭厂商名假设来源。
 * 兜底通道现网实测(2026-12-22):anthropic sitemap 291 篇 /news/ 带 lastmod;
 * kimi sitemap **无文章**(只列产品页)且无 RSS 自动发现——兜底只能走列表页通用抽取。
 */
import { fetchWithRetry } from "@/lib/net/fetch-with-retry";

import { CrawlHttpError, ParseDriftError, isTransientCrawlError } from "../../collect/crawl-errors";
import { RateLimitedError } from "../../telegram/adapters/rss";
import { describeCrawlError } from "../../telegram/crawl-error";
import type { InsightSource } from "../source-registry";

import {
  parseAnthropicNews,
  parseArticleLinks,
  parseDeepseekSitemap,
  parseKimiBlog,
  parseVendorFeed,
  parseVendorSitemap,
  type VendorItem,
} from "./parse";

const CRAWLER_UA = "aitech-hub-crawler/0.1 (+https://17aitech.com)";
const FETCH_TIMEOUT_MS = 20_000;
/** 单源单轮条目上限(方案 §5.1:每源单轮 ≤20 条) */
export const VENDOR_MAX_ITEMS = 20;

export type VendorKind = "rss" | "html" | "sitemap" | "generic";

/** 单条发现策略:一种通道 + 其解析器。url 缺省 = 渠道行 URL(后台可调那条),
 * 只允许链上第一条缺省——兜底通道入口钉在代码侧,不随后台 URL 漂。 */
export interface VendorStrategy {
  kind: VendorKind;
  url?: string;
  /** 列表原始文本 → 统一条目(纯函数,单测覆盖);0 条 = 切下一条 */
  parse: (raw: string, baseUrl: string) => VendorItem[];
}

export interface VendorDef {
  /** config.vendorKey 与 crawl_source.name=`vendor:<key>` 的 key */
  key: string;
  label: string;
  /** insight_entity_event.vendor 落库值(稳定短标识,展示名由界面映射) */
  vendorName: string;
  insightSource: InsightSource;
  defaultUrl: string;
  /** 有序发现链:首选 → 兜底;末位建议 generic(有列表页的源) */
  strategies: VendorStrategy[];
}

const ANTHROPIC_SITEMAP_URL = "https://www.anthropic.com/sitemap.xml";
const ANTHROPIC_NEWS_PATH = /^\/news\/[a-z0-9-]+$/;
const KIMI_BLOG_PATH = /\/blog\/[a-z0-9-]+$/;

export const VENDOR_DEFS: VendorDef[] = [
  {
    key: "openai",
    label: "OpenAI 官方动态",
    vendorName: "OpenAI",
    insightSource: "vendor-openai",
    defaultUrl: "https://openai.com/news/rss.xml",
    strategies: [{ kind: "rss", parse: parseVendorFeed }],
  },
  {
    key: "anthropic",
    label: "Anthropic 官方动态",
    vendorName: "Anthropic",
    insightSource: "vendor-anthropic",
    defaultUrl: "https://www.anthropic.com/news",
    strategies: [
      { kind: "html", parse: parseAnthropicNews },
      {
        kind: "sitemap",
        url: ANTHROPIC_SITEMAP_URL,
        parse: (xml, base) => parseVendorSitemap(xml, base, ANTHROPIC_NEWS_PATH),
      },
      {
        kind: "generic",
        parse: (html, base) => parseArticleLinks(html, base, ANTHROPIC_NEWS_PATH),
      },
    ],
  },
  {
    key: "google",
    label: "Google AI 官方博客",
    vendorName: "Google",
    insightSource: "vendor-google",
    defaultUrl: "https://blog.google/technology/ai/rss/",
    strategies: [{ kind: "rss", parse: parseVendorFeed }],
  },
  {
    key: "deepseek",
    label: "DeepSeek 官方动态",
    vendorName: "DeepSeek",
    insightSource: "vendor-deepseek",
    defaultUrl: "https://api-docs.deepseek.com/sitemap.xml",
    strategies: [{ kind: "sitemap", parse: parseDeepseekSitemap }],
  },
  {
    key: "qwen",
    label: "Qwen 官方博客",
    vendorName: "Qwen",
    insightSource: "vendor-qwen",
    defaultUrl: "https://qwenlm.github.io/blog/index.xml",
    strategies: [{ kind: "rss", parse: parseVendorFeed }],
  },
  {
    key: "kimi",
    label: "Kimi 官方博客",
    vendorName: "Kimi",
    insightSource: "vendor-kimi",
    defaultUrl: "https://www.kimi.com/blog",
    strategies: [
      { kind: "html", parse: parseKimiBlog },
      { kind: "generic", parse: (html, base) => parseArticleLinks(html, base, KIMI_BLOG_PATH) },
    ],
  },
];

/** config.vendorKey → def;未注册 key 返回 null(编排层抛错计源失败) */
export function resolveVendorDef(config: unknown): VendorDef | null {
  const key =
    typeof config === "object" && config !== null && "vendorKey" in config
      ? String((config as Record<string, unknown>).vendorKey)
      : "";
  return VENDOR_DEFS.find((d) => d.key === key) ?? null;
}

/** 拉取列表原文(快照与解析共用同一份文本);网络瞬态轮内重试 1 次(#357);
 * 429 抛 RateLimitedError 交 crawlSource 顺延不记失败,其余非 2xx 抛错计源失败 */
export async function fetchVendorList(url: string): Promise<string> {
  const res = await fetchWithRetry(
    url,
    {
      headers: {
        "user-agent": CRAWLER_UA,
        accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html",
      },
    },
    { timeoutMs: FETCH_TIMEOUT_MS },
  );
  if (res.status === 429) throw new RateLimitedError();
  if (!res.ok) throw new CrawlHttpError(res.status, `vendor feed HTTP ${res.status}`);
  return res.text();
}

export interface VendorDiscovery {
  items: VendorItem[];
  /** 命中的策略序号(0=首选;>0=走了兜底) */
  strategy: number;
  /** 首选空产出、兜底命中 → true(降级成功:编排层记日志,不计源失败) */
  viaFallback: boolean;
}

export interface VendorDiscoveryHooks {
  /** 每条通道取到原文即回调(快照须在解析之前落盘);tab=首选 feed/其余按通道名 */
  onRaw?: (tab: string, html: string) => Promise<void>;
}

/** 沿发现链取数+解析,产出 ≥1 条即止。全链失败:全瞬态原样上抛(等自愈),
 * 否则 ParseDriftError 带各通道一句话原因(健康度「疑似改版」+ 巡检直接可读);
 * 429 立即上抛不再试后续通道(限频时继续打是雪上加霜)。 */
export async function discoverVendorItems(
  def: VendorDef,
  channelUrl: string,
  hooks: VendorDiscoveryHooks = {},
): Promise<VendorDiscovery> {
  const failures: string[] = [];
  const errors: unknown[] = [];
  for (const [i, s] of def.strategies.entries()) {
    const url = s.url ?? channelUrl;
    const tab = i === 0 ? "feed" : s.kind;
    try {
      const raw = await fetchVendorList(url);
      await hooks.onRaw?.(tab, raw);
      const items = s.parse(raw, url);
      if (items.length > 0) return { items, strategy: i, viaFallback: i > 0 };
      failures.push(`${s.kind} 解析 0 条`);
    } catch (e) {
      if (e instanceof RateLimitedError) throw e;
      failures.push(`${s.kind}: ${describeCrawlError(e)}`);
      errors.push(e);
    }
  }
  if (
    errors.length > 0 &&
    errors.length === failures.length &&
    errors.every(isTransientCrawlError)
  ) {
    throw errors[errors.length - 1];
  }
  throw new ParseDriftError(
    `${def.label} 全部发现通道失败(${failures.join(";")})`,
    errors.length > 0 ? { cause: errors[errors.length - 1] } : undefined,
  );
}
