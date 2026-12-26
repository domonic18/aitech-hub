/**
 * MCP 运维面·套餐行巡查只读工具(#347 附带诉求,2026-12-01):与
 * list_model_pricing 同口径,补上 coding_plan(套餐)表的行级读侧——
 * 此前 plan 表行级(read 工具)不可见,运营侧拿不到行 id/note/isPinned/dataAsOf,
 * 无法核实「采集成功却刷新不落地」这类症(如人工定稿行误标【待复核】)。
 *
 * 口径纪律:健康读侧复用 listPricingSourceHealth(后台板面同源,走 45s 进程内
 * 缓存),源↔行走 source-resolve(行上 source_key provenance 精确优先,存量行
 * 按 vendor + 产出面推断兜底);
 * 只读入参有界(limit ≤100),审计记键与条数不记正文。
 */
import { z } from "zod";

import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { listPricingSourceHealth } from "@/lib/pricing/health";
import { buildPricingSourceResolver } from "@/lib/pricing/source-resolve";

import { fail, json } from "./json";
import { cachedBlock } from "./ops-readers";
import { defineTool, type McpToolDef } from "./registry";

/** Decimal(12,2) → number(展示口径;单批 ≤100 行) */
const dec = (v: { toNumber(): number } | null): number | null => (v === null ? null : v.toNumber());

export const opsPlanTools: McpToolDef[] = [
  defineTool(
    "list_plan_pricing",
    "套餐(Coding Plan)行清单:巡查套餐牌位状态的只读工具,模型牌价行清单" +
      "(list_model_pricing)的套餐表对偶。返回行 id、厂商、套餐名、三档价(月/季/年)、" +
      "状态(pending 待审/enabled 已上架/disabled 已下架)、是否带【待复核】标、" +
      "是否人工定稿(is_pinned=true 的行采集不覆盖刷新)、数据截至日,以及该行厂商" +
      "对应套餐采集源的健康状态。典型用法:核对「采集成功但刷新不落地」——先看" +
      "isPinned 是否被误设人工定稿,再看 note 里的【待复核】标与 sourceHealth。",
    {
      status: z
        .enum(["pending", "enabled", "disabled", "all"])
        .default("pending")
        .describe("行状态筛选;缺省 pending(待审队列)"),
      vendor: z.string().max(40).optional().describe("按厂商模糊过滤(包含匹配)"),
      onlyRecheck: z
        .boolean()
        .optional()
        .describe("只看带【待复核】标的行(源上次采集失败、价已陈旧)"),
      limit: z.number().int().min(1).max(100).default(50).describe("本页条数"),
      offset: z.number().int().min(0).max(10000).default(0).describe("翻页偏移"),
    },
    async (args, actor) => {
      try {
        const vendor = args.vendor?.trim() ?? "";
        const where = {
          ...(args.status !== "all" ? { status: args.status } : {}),
          ...(vendor !== "" ? { vendor: { contains: vendor } } : {}),
          ...(args.onlyRecheck === true ? { note: { contains: "【待复核" } } : {}),
        };
        const [total, rows, sources] = await Promise.all([
          prisma.codingPlan.count({ where }),
          prisma.codingPlan.findMany({
            where,
            orderBy: [{ vendor: "asc" }, { planName: "asc" }],
            skip: args.offset,
            take: args.limit,
            select: {
              id: true,
              vendor: true,
              planName: true,
              currency: true,
              monthlyFee: true,
              quarterlyFee: true,
              yearlyFee: true,
              status: true,
              note: true,
              isPinned: true,
              dataAsOf: true,
              sourceKey: true,
            },
          }),
          cachedBlock("pricing", listPricingSourceHealth),
        ]);
        // 源↔行同 health 读侧:source_key provenance 优先,存量行按 vendor + 产出面兜底
        const resolveSource = buildPricingSourceResolver(sources);
        logger.info({
          event: "mcp.list_plan_pricing",
          actor,
          status: args.status,
          vendor: vendor !== "" ? vendor : null,
          onlyRecheck: args.onlyRecheck === true,
          count: rows.length,
          total,
        });
        return json({
          total,
          offset: args.offset,
          limit: args.limit,
          count: rows.length,
          rows: rows.map((r) => {
            const src =
              resolveSource({ vendor: r.vendor, target: "plan", sourceKey: r.sourceKey }) ?? null;
            return {
              id: r.id.toString(),
              vendor: r.vendor,
              planName: r.planName,
              currency: r.currency,
              monthlyFee: dec(r.monthlyFee),
              quarterlyFee: dec(r.quarterlyFee),
              yearlyFee: dec(r.yearlyFee),
              status: r.status,
              hasRecheckMark: (r.note ?? "").includes("【待复核"),
              isPinned: r.isPinned,
              dataAsOf: r.dataAsOf.toISOString().slice(0, 10),
              note: r.note === null ? null : r.note.slice(0, 120),
              sourceHealth:
                src === null
                  ? null
                  : { status: src.status, consecutiveFails: src.consecutiveFails },
            };
          }),
        });
      } catch (e) {
        return fail(e);
      }
    },
  ),
];
