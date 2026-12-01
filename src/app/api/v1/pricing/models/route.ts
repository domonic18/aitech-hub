/**
 * GET /api/v1/pricing/models — 牌价列表(GEO 第 4 周批,plan §5.2):
 * 筛选(provider/modality/unit)+ keyset 游标翻页 + updated_since 增量。
 * 匿名日配额 → 超限 429;ETag/304;命名爬虫取数入 stats_agent_daily。
 */
import { type NextRequest } from "next/server";

import { consumeV1Quota, ingestV1AgentFetch, v1Json, v1TooMany, v1VisitorKey } from "@/lib/v1/gate";
import { listV1Pricing, parseV1Date } from "@/lib/v1/queries";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const quota = await consumeV1Quota(v1VisitorKey(req));
  if (!quota.allowed) return v1TooMany(quota);
  const p = req.nextUrl.searchParams;
  const data = await listV1Pricing({
    provider: p.get("provider"),
    modality: p.get("modality"),
    unit: p.get("unit"),
    cursor: p.get("cursor"),
    updatedSince: parseV1Date(p.get("updated_since")),
  });
  await ingestV1AgentFetch(req, { surface: "pricing_api", entityKind: "none", entityKey: "" });
  return v1Json(data, quota, req);
}
