/**
 * GET /api/v1/openapi.json — 数据面的机器可读契约(GEO 第 4 周批)。
 * 不计配额(自描述,agent 一次取走),带 ETag/304 与与数据面一致的 Cache-Control。
 * 文档内容出自 ./openapi 的纯函数;改字段契约与该文件同批改。
 */
import { type NextRequest, NextResponse } from "next/server";

import { etagOf, notModified, V1_CACHE_MAX_AGE } from "@/lib/v1/gate";
import { buildV1OpenApi } from "@/lib/v1/openapi";
import { siteUrl } from "@/lib/seo/site";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const body = JSON.stringify(buildV1OpenApi(siteUrl()));
  const etag = etagOf(body);
  const headers: Record<string, string> = {
    ETag: etag,
    "Cache-Control": `public, max-age=${V1_CACHE_MAX_AGE}, s-maxage=${V1_CACHE_MAX_AGE}`,
    "Content-Type": "application/json; charset=utf-8",
  };
  if (notModified(req.headers.get("if-none-match"), etag)) {
    return new NextResponse(null, { status: 304, headers });
  }
  return new NextResponse(body, { status: 200, headers });
}
