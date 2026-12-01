/**
 * GET /api/v1/pricing/models/{slug} — 单模型全量报价(GEO 第 4 周批,plan §5.2):
 * 主报价(一手价优先,与维度页事实卡同规则)+ 各渠道报价。
 * 未知 slug → 404,且**命名爬虫拼错也留痕**(stats_agent_daily 记 not_found——
 * 扩源 backlog 的唯一来源;DB 故障抛 500 绝不冒充 not_found)。
 */
import { type NextRequest } from "next/server";

import { sanitizeEntityKey } from "@/lib/stats/agent";
import {
  consumeV1Quota,
  ingestV1AgentFetch,
  v1Json,
  v1NotFound,
  v1TooMany,
  v1VisitorKey,
} from "@/lib/v1/gate";
import { getV1Model } from "@/lib/v1/queries";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ modelKey: string }> },
): Promise<Response> {
  const { modelKey } = await params;
  const quota = await consumeV1Quota(v1VisitorKey(req));
  if (!quota.allowed) return v1TooMany(quota);
  const data = await getV1Model(modelKey);
  const status = data === null ? "not_found" : "ok";
  await ingestV1AgentFetch(
    req,
    { surface: "pricing_api", entityKind: "model", entityKey: sanitizeEntityKey(modelKey) },
    status,
  );
  if (data === null) return v1NotFound("model");
  return v1Json(data, quota, req);
}
