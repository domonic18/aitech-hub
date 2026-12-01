/**
 * GET /api/v1/meta — 数据截至日 / 许可 / 配额(GEO 第 4 周批,plan §5.2)。
 * agent 同步调度与增量拉取的锚点:version 串只增不改语义。
 */
import { type NextRequest } from "next/server";

import { consumeV1Quota, v1Json, v1TooMany, v1VisitorKey } from "@/lib/v1/gate";
import { getV1Meta } from "@/lib/v1/queries";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const quota = await consumeV1Quota(v1VisitorKey(req));
  if (!quota.allowed) return v1TooMany(quota);
  const data = await getV1Meta();
  return v1Json(data, quota, req);
}
