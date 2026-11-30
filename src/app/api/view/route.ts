import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { ADMIN_ROLE } from "@/lib/auth/constants";
import { ACCESS_COOKIE_NAME, verifyAccessToken } from "@/lib/auth/session";
import { PATH_MAX, REFERRER_MAX, SEARCH_TERM_MAX } from "@/lib/constants";
import { env } from "@/lib/env";
import { isSameOrigin } from "@/lib/http/origin";
import { clientIp } from "@/lib/http/request";
import { apiEnvelope } from "@/lib/http/response";
import { prisma } from "@/lib/db";
import { ingestView } from "@/lib/stats/ingest";

/**
 * 全站 beacon 上报(arch/05-services §5 stats:POST /api/view;requirement §3.5)。
 * 公开接口:去 bot/去管理员;UV 用 IP+UA 哈希(不存明文 IP);mutation 类需同源校验。
 */
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  path: z.string().min(1, "path 不能为空").max(PATH_MAX),
  referrer: z.string().max(REFERRER_MAX).optional(),
  q: z.string().max(SEARCH_TERM_MAX).optional(), // /search 页搜索词原文;归一与截断在 ingestView 侧
  hitCount: z.number().int().min(0).max(10_000).optional(), // /search 命中数(M34 批①,SearchHitMeta 透传)
  cite: z.string().max(20).optional(), // 引用回链标记(2026-11-29 GEO 批):?c=ai 的值;仅 ai 会被归因
});

/**
 * 在线用户展示标识(M28 批②增量):登录非管理员用户查库取用户名(缺省邮箱),
 * 未登录返空串——presence 心跳落明文 IP(admin 在 ingestView 前已整体剔除,
 * 不会走到这;查库失败按匿名兜底,少个标识可接受)。
 */
async function presenceUserLabel(userId: string): Promise<string> {
  try {
    const u = await prisma.userAccount.findUnique({
      where: { id: BigInt(userId) },
      select: { username: true, email: true },
    });
    return (u?.username ?? u?.email ?? "").slice(0, 100);
  } catch {
    return "";
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(req)) return apiEnvelope(403, "cross-origin forbidden");

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return apiEnvelope(400, "invalid json");
  }
  const parsed = bodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return apiEnvelope(400, `invalid body: ${parsed.error.issues.map((i) => i.message).join(";")}`);
  }

  const session = await verifyAccessToken(req.cookies.get(ACCESS_COOKIE_NAME)?.value);
  // 登录非管理员才查库解析标识(未登录/admin 均不查;label 空串按匿名落 IP)
  const presenceLabel =
    session && session.role !== ADMIN_ROLE ? await presenceUserLabel(session.sub) : "";
  await ingestView({
    path: parsed.data.path,
    referrer: parsed.data.referrer ?? "",
    ua: req.headers.get("user-agent") ?? "",
    ip: clientIp(req),
    salt: env.AUTH_SECRET,
    isAdmin: session?.role === ADMIN_ROLE,
    q: parsed.data.q,
    hitCount: parsed.data.hitCount,
    cite: parsed.data.cite,
    presenceLabel: presenceLabel || undefined,
  });
  // 204 无包络:beacon 场景客户端不消费响应体
  return new NextResponse(null, { status: 204 });
}
