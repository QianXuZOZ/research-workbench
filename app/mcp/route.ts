import { createMcpHandler } from "@modelcontextprotocol/server";
import { authorizeMcpRequest, mcpAuthStorage, requiredScopesForMcpRequest } from "@/lib/mcp-auth";
import { buildResearchMcpServer } from "@/lib/mcp-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handler = createMcpHandler(buildResearchMcpServer);

async function serve(request: Request) {
  const requiredScopes = await requiredScopesForMcpRequest(request);
  const auth = authorizeMcpRequest(request, requiredScopes);
  if (!auth.ok) return auth.response;
  return mcpAuthStorage.run(auth.auth, () => handler.fetch(request));
}

export const GET = serve;
export const POST = serve;
export const DELETE = serve;
