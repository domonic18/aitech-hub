/**
 * GET /api/v1/index/daily — AI 智能指数日序列 + 逐模型 ECI(GEO 第 4 周批,plan §5.2)。
 * from/to 可只给一端;from > to 自然返回空序列(不报错,agent 好处理)。
 */
import { type NextRequest } from "next/server";

import { consumeV1Quota, ingestV1AgentFetch, v1Json, v1TooMany, v1VisitorKey } from "@/lib/v1/gate";
import { getV1Index, parseV1Date } from "@/lib/v1/queries";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const quota = await consumeV1Quota(v1VisitorKey(req));
  if (!quota.allowed) return v1TooMany(quota);
  const p = req.nextUrl.searchParams;
  const data = await getV1Index(
    parseV1Date(p.get("from")) ?? new Date(0),
    parseV1Date(p.get("to")) ?? new Date("2999-12-31"),
  );
  await ingestV1AgentFetch(req, { surface: "index_api", entityKind: "none", entityKey: "" });
  return v1Json(data, quota, req);
}
