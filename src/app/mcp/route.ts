/**
 * POST /mcp — 公开数据 MCP 端点(GEO 第 5 周批,plan 决策 3/9):与 /api/mcp
 * (PAT 门禁的内部 agent 面)完全独立的新端点——匿名只读、免鉴权,写面绝不开放。
 *
 * - 配额只计 tools/call(initialize/tools/list 是握手不计):1000 次/日按访客
 *   指纹(IP+UA 哈希),与 /api/v1 数据面的 5000 分池;超限 429 + Retry-After
 *   (MCP Streamable HTTP 规范允许 HTTP 级限流响应)。
 * - 每次工具调用记 stats_agent_daily(面别 pricing_mcp/index_api;/mcp 上全是
 *   agent,UA 判名在工具面 tools.public 做)。
 * - 每请求新建 server + transport 即弃(stateless,同 /api/mcp 口径,配合多实例)。
 * GET/DELETE 不导出 → Next 自动 405,不留半实现。
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { createPublicMcpServer, isToolsCallBody, mcpAgentName } from "@/lib/mcp/tools.public";
import { consumeV1Quota, v1TooMany, v1VisitorKey, V1_MCP_DAILY_QUOTA } from "@/lib/v1/gate";

export const runtime = "nodejs";

/** 公开 MCP 配额池(与数据面 v1:quota 分池:同族不同额) */
const MCP_QUOTA_BUDGET = { limit: V1_MCP_DAILY_QUOTA, prefix: "v1:mcp-quota" } as const;

export async function POST(req: Request): Promise<Response> {
  let quotaNeeded = false;
  try {
    quotaNeeded = isToolsCallBody(await req.clone().json());
  } catch {
    /* 非 JSON body:不计配额,交给 transport 回协议级 parse error */
  }
  if (quotaNeeded) {
    const quota = await consumeV1Quota(v1VisitorKey(req), MCP_QUOTA_BUDGET);
    if (!quota.allowed) return v1TooMany(quota);
  }

  const server = createPublicMcpServer({
    agentName: mcpAgentName(req.headers.get("user-agent")),
  });
  // 不设 sessionIdGenerator = stateless;enableJsonResponse 走直连 JSON 响应
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    await transport.close();
    await server.close();
  }
}
