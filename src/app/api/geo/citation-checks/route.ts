/**
 * 引用抽样 admin API(GEO 第 3 周批):抽样单 / 记录 / 汇总。
 *
 * 守卫走 requireAdminRequest(会话通道专用,PAT 不得触达——抽样记录会写进
 * 对外的周报与护栏指标,不能让外部 agent 随手改自己的被引率)。
 *
 * 路径按仓库惯例落顶层域目录,无 /api/admin/ 命名空间。
 */
import { type NextRequest, type NextResponse } from "next/server";
import { z } from "zod";

import { requireAdminRequest } from "@/lib/auth/guard";
import { buildSampleSheet, recordCheck, summarizeChecks } from "@/lib/geo/citation-check";
import { SAMPLING_PLATFORMS } from "@/lib/geo/sampling";
import { apiEnvelope } from "@/lib/http/response";

export const dynamic = "force-dynamic";

const recordSchema = z.object({
  questionId: z.string().min(1).max(80),
  platform: z.string().min(1).max(30),
  answer: z.string().min(1).max(20000),
});

export async function GET(req: NextRequest): Promise<NextResponse> {
  const admin = await requireAdminRequest(req);
  if (!admin) return apiEnvelope(401, "unauthorized");
  const [sheet, summary] = await Promise.all([buildSampleSheet(), summarizeChecks(7)]);
  return apiEnvelope(0, "ok", { platforms: SAMPLING_PLATFORMS, sheet, summary });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const admin = await requireAdminRequest(req);
  if (!admin) return apiEnvelope(401, "unauthorized");
  const parsed = recordSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return apiEnvelope(400, "bad request");
  const result = await recordCheck(parsed.data);
  return apiEnvelope(0, "ok", result);
}
