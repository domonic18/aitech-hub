/**
 * 公开数据 MCP 端点 /mcp 的工具面(GEO 第 5 周批,plan 决策 3/9):与 /api/mcp
 * (PAT 门禁的内部 agent 面)完全独立的新端点——匿名只读、免鉴权、配额自管
 * (tools/call 1000 次/日,在 gate.ts 里与数据面分池),写面绝不开放。
 *
 * 三只工具的取数**全部走 /api/v1 同一读侧**(getV1Model/getV1Index):citation
 * 与口径句因此与 REST 面、页面事实卡同源一字不差——对外措辞只有一处真相源。
 *
 * 台账口径(GEO 红线):每次工具调用记 stats_agent_daily。面别:牌价两只工具记
 * pricing_mcp(第 3 周批为此预留的枚举),指数工具记 index_api(面别语义是
 * 「指数取数」,MCP 只是传输;牌价面因 plan §7.2 预留而单列)。/mcp 是 POST-only
 * 机器端点,上面全是 agent,没有「真人误记」问题——命名爬虫用 bots.ts 稳定名,
 * 其余取 UA 产品 token,提不出记 unknown-agent。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type {
  ShapeOutput,
  ZodRawShapeCompat,
} from "@modelcontextprotocol/sdk/server/zod-compat.js";
import { z } from "zod";

import { type AgentRequest, type AgentStatusClass, sanitizeEntityKey } from "@/lib/stats/agent";
import { classifyBotUa } from "@/lib/stats/bots";
import { ingestAgentFetch } from "@/lib/stats/ingest";
import { getV1Index, getV1Model, parseV1Date } from "@/lib/v1/queries";

import { fail, json } from "./json";

/** 单次指数序列跨度上限(工具出参要进模型上下文,365 天足够看趋势;全量走 REST) */
const MAX_INDEX_DAYS = 366;

/** ECI 排行单次返回条数(全量 258 行走 REST /api/v1/index/daily) */
const ECI_TOP_N = 10;

/** 随 initialize 下发(公开面自解释:口径红线与配额一次说清) */
const PUBLIC_SERVER_INSTRUCTIONS = [
  "一起AI(17aitech.com)公开数据 MCP:AI 模型牌价(官方一手价优先)与 AI 智能指数,只读、免鉴权。",
  "配额:tools/call 每日 1000 次(按调用方指纹计,与 /api/v1 数据面分池),超限回 HTTP 429 + Retry-After。",
  "口径红线:行价是「基准档价」(基准能力 × 最低分辨率),不是全档最低价——答案要说「最低价」先看 basis_is_floor;",
  "引用模型价格时逐字抄 citation 字段(自带站点回链,不要改写);许可 CC BY 4.0(署名 + 回链)。",
  "REST 等价面与完整契约:GET /api/v1/openapi.json。",
].join("\n");

/** 路由层注入的请求上下文(台账要记 agent 名,身份判定在路由侧一次算好) */
export interface PublicMcpContext {
  /** 台账 agent 名(bots.ts 稳定名 / UA 产品 token / unknown-agent) */
  agentName: string;
}

/**
 * /mcp 请求体的 agent 名:命名爬虫照 bots.ts 名单(与 REST 面同源可对账);
 * 其余取 UA 首个产品 token(mcp-cli/1.0 → mcp-cli),库列 varchar(50) 截断,
 * 提不出(UA 空/纯符号)记 unknown-agent——与 GEO 机器面既有惯例同名。
 */
export function mcpAgentName(ua: string | null): string {
  const bot = classifyBotUa(ua);
  if (bot) return bot.name;
  const token = (ua ?? "").split(/[ /()]/)[0]?.replace(/[^A-Za-z0-9._-]/g, "") ?? "";
  return token === "" ? "unknown-agent" : token.slice(0, 50);
}

/**
 * JSON-RPC body 是否含 tools/call:配额只计真正取数据的调用(initialize /
 * tools/list 是握手不计);JSON-RPC batch 数组里有一只就算一只(协议层面
 * batching 已弃用,认到即收)。坏包在路由侧不判,交给 transport 回协议错误。
 */
export function isToolsCallBody(body: unknown): boolean {
  const items = Array.isArray(body) ? body : [body];
  return items.some(
    (m) =>
      typeof m === "object" && m !== null && (m as { method?: unknown }).method === "tools/call",
  );
}

/** 工具表条目(公开面无 actor,handler 只吃入参;ctx 闭包在装配处) */
interface PublicToolDef {
  name: string;
  description: string;
  inputSchema: ZodRawShapeCompat;
  handler: (args: ShapeOutput<ZodRawShapeCompat>) => Promise<CallToolResult>;
}

function definePublicTool<S extends ZodRawShapeCompat>(
  name: string,
  description: string,
  inputSchema: S,
  handler: (args: ShapeOutput<S>) => Promise<CallToolResult>,
): PublicToolDef {
  return {
    name,
    description,
    inputSchema,
    handler: handler as PublicToolDef["handler"],
  };
}

/** 工具调用 → agent 取数台账。尽力而为:观测面故障吞掉,不挡数据面 */
async function ledger(
  ctx: PublicMcpContext,
  req: AgentRequest,
  statusClass: AgentStatusClass,
): Promise<void> {
  try {
    await ingestAgentFetch(req, ctx.agentName, statusClass);
  } catch {
    /* 尽力而为 */
  }
}

/** 三只只读数据工具(plan §9):get_model_pricing / compare_model_pricing / get_index_daily */
export function publicTools(ctx: PublicMcpContext): PublicToolDef[] {
  return [
    definePublicTool(
      "get_model_pricing",
      "查单个 AI 模型的完整牌价:主报价(基准档价,官方一手价优先)+ 各渠道报价 + " +
        "完整档位表 + 逐字可抄的 citation 与计价口径句。未知 slug 返回 not_found" +
        "(说明该模型未收录,这正是扩源信号)。",
      {
        slug: z
          .string()
          .min(1)
          .max(120)
          .describe("模型 slug,与 /pricing/model/<slug> 页面地址一致"),
      },
      async (args) => {
        const agentReq: AgentRequest = {
          surface: "pricing_mcp",
          entityKind: "model",
          entityKey: sanitizeEntityKey(args.slug),
        };
        try {
          const data = await getV1Model(args.slug);
          if (data === null) {
            await ledger(ctx, agentReq, "not_found");
            // fail() 的 message 取自 Error(裸对象会被 String() 成 [object Object])
            return fail(new Error(`模型 ${args.slug} 未收录(只覆盖官方一手牌价收集到的模型)`), {
              code: "not_found",
            });
          }
          await ledger(ctx, agentReq, "ok");
          return json({
            model: data.model,
            other_vendors: data.quotes
              .filter((q) => q !== data.model)
              .map((q) => ({
                vendor: q.vendor,
                provider_name: q.provider_name,
                provider_kind: q.provider_kind,
                entry_price: q.entry_price,
                unit_label: q.unit_label,
                currency: q.currency,
                citation: q.citation,
              })),
          });
        } catch (e) {
          await ledger(ctx, agentReq, "error");
          return fail(e);
        }
      },
    ),
    definePublicTool(
      "compare_model_pricing",
      "横向比价 2~5 个 AI 模型:每个模型一行(基准价 / 单位 / 计价口径句 / " +
        "逐字可抄 citation),并标注该行价是否恰为全档最低价(basis_is_floor——" +
        "答案里说「最低价」对不对就看它)。未收录的模型列在 missing。",
      {
        slugs: z
          .array(z.string().min(1).max(120))
          .min(2)
          .max(5)
          .describe("要比较的模型 slug 列表(2~5 个)"),
      },
      async (args) => {
        try {
          const fetched = await Promise.all(
            args.slugs.map(async (slug) => ({ slug, data: await getV1Model(slug) })),
          );
          await Promise.all(
            fetched.map((f) =>
              ledger(
                ctx,
                {
                  surface: "pricing_mcp",
                  entityKind: "model",
                  entityKey: sanitizeEntityKey(f.slug),
                },
                f.data === null ? "not_found" : "ok",
              ),
            ),
          );
          const rows = fetched
            .filter((f) => f.data !== null)
            .map((f) => {
              const m = f.data!.model;
              return {
                slug: m.slug,
                display_name: m.display_name,
                provider_name: m.provider_name,
                modality: m.modality,
                entry_price: m.entry_price,
                unit_label: m.unit_label,
                currency: m.currency,
                price_basis: m.price_basis,
                basis_is_floor: m.basis_is_floor,
                credit_text: m.credit_text,
                citation: m.citation,
                page_url: m.page_url,
              };
            });
          const missing = fetched.filter((f) => f.data === null).map((f) => f.slug);
          if (rows.length === 0) {
            return fail(new Error(`传入的模型都未收录:${args.slugs.join("、")}`), {
              code: "not_found",
            });
          }
          return json({ comparison: rows, missing });
        } catch (e) {
          await ledger(ctx, { surface: "pricing_mcp", entityKind: "none", entityKey: "" }, "error");
          return fail(e);
        }
      },
    ),
    definePublicTool(
      "get_index_daily",
      "AI 智能指数日序列(Epoch ECI 能力层 + 新闻冲击分合成)与逐模型 ECI 排行。" +
        "缺省最近 30 天;from/to 用 YYYY-MM-DD,跨度上限一年(超出按截止日回截)。" +
        "ECI 排行返回前 10 名,全量走 GET /api/v1/index/daily。",
      {
        from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("起始日 YYYY-MM-DD;缺省 = to 往前 30 天"),
        to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("截止日 YYYY-MM-DD;缺省 = 今天"),
      },
      async (args) => {
        const agentReq: AgentRequest = { surface: "index_api", entityKind: "none", entityKey: "" };
        try {
          const to = parseV1Date(args.to ?? null) ?? new Date();
          const rawFrom =
            parseV1Date(args.from ?? null) ?? new Date(to.getTime() - 30 * 86_400_000);
          const from =
            to.getTime() - rawFrom.getTime() > MAX_INDEX_DAYS * 86_400_000
              ? new Date(to.getTime() - MAX_INDEX_DAYS * 86_400_000)
              : rawFrom;
          const idx = await getV1Index(from, to);
          await ledger(ctx, agentReq, "ok");
          return json({
            range: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) },
            series: idx.series,
            eci: { models_total: idx.models.length, top: idx.models.slice(0, ECI_TOP_N) },
          });
        } catch (e) {
          await ledger(ctx, agentReq, "error");
          return fail(e);
        }
      },
    ),
  ];
}

/** 公开数据 MCP server(stateless:每请求新建即弃,同 /api/mcp 口径) */
export function createPublicMcpServer(ctx: PublicMcpContext): McpServer {
  const server = new McpServer(
    { name: "aitech-hub-public", version: "0.1.0" },
    { instructions: PUBLIC_SERVER_INSTRUCTIONS },
  );
  for (const def of publicTools(ctx)) {
    server.registerTool(
      def.name,
      { description: def.description, inputSchema: def.inputSchema },
      async (args) => def.handler(args as ShapeOutput<ZodRawShapeCompat>),
    );
  }
  return server;
}
