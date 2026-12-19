import { AsyncLocalStorage } from "node:async_hooks";
import { secureCompare } from "@/lib/auth";
import { WORKBENCH_SCOPES, oauthChallenge, validateOAuthAccessToken, type WorkbenchScope } from "@/lib/oauth";

const readTools = new Set([
  "get_profile",
  "search_workspace",
  "search_records",
  "list_records",
  "get_record",
  "get_dashboard",
  "get_focus",
  "list_inbox",
  "get_weekly_review",
  "get_research_context",
  "list_tasks",
  "list_topics",
  "get_topic_tree",
  "get_step_context",
  "lookup_literature",
  "list_promotions",
]);

const writeTools = new Set([
  "create_record","update_record","archive_record",
  "create_task","update_task","archive_task",
  "capture_item","process_inbox_item",
  "save_weekly_review",
  "link_records",
  "link_promotion_evidence",
  "bulk_create_records","bulk_update_records",
  "bulk_create_tasks","bulk_update_tasks",
  "create_topic","update_topic","archive_topic",
  "add_child_steps","update_step","record_step_result",
  "upload_attachment",
]);

const deleteTools = new Set([
  "delete_record","delete_task","delete_link",
  "delete_inbox_item","delete_attachment","delete_weekly_review",
  "delete_promotion_evidence",
  "bulk_delete_records","bulk_delete_tasks",
  "delete_topic","delete_step",
]);

const deleteBulkOperations = new Set(["delete_records", "delete_tasks"]);

export type McpAuthContext =
  | { kind: "static"; adminId: null; scopes: WorkbenchScope[] }
  | { kind: "oauth"; adminId: string; clientId: string; scopes: string[] };

export const mcpAuthStorage = new AsyncLocalStorage<McpAuthContext>();

export function getCurrentMcpAuth(): McpAuthContext | null {
  return mcpAuthStorage.getStore() ?? null;
}

function unauthorized(scope: WorkbenchScope | WorkbenchScope[], error = "invalid_token", description = "A valid MCP access token is required.") {
  let challenge = "Bearer";
  try { challenge = oauthChallenge(scope, error, description); } catch {}
  return Response.json({ error: "Unauthorized" }, {
    status: 401,
    headers: { "WWW-Authenticate": challenge, "Cache-Control": "no-store" },
  });
}

export function authorizeMcpRequest(request: Request, requiredScope: WorkbenchScope | WorkbenchScope[] = "workbench.read") {
  const normalized = [...new Set(Array.isArray(requiredScope) ? requiredScope : [requiredScope])];
  const required = normalized.length ? normalized : (["workbench.read"] satisfies WorkbenchScope[]);

  const header = request.headers.get("authorization") ?? "";
  const supplied = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!supplied) return { ok: false as const, response: unauthorized(required) };

  const configured = process.env.MCP_ACCESS_TOKEN?.trim() ?? "";
  if (configured.length >= 32 && secureCompare(supplied, configured)) {
    return { ok: true as const, auth: { kind: "static", adminId: null, scopes: [...WORKBENCH_SCOPES] } satisfies McpAuthContext };
  }

  let oauth = null;
  try { oauth = validateOAuthAccessToken(supplied); } catch {}
  if (!oauth) return { ok: false as const, response: unauthorized(required) };

  const missing = required.filter((scope) => !oauth.scopes.includes(scope));
  if (missing.length > 0) {
    const challengeScopes = WORKBENCH_SCOPES.filter((scope) => oauth.scopes.includes(scope) || missing.includes(scope));
    return {
      ok: false as const,
      response: unauthorized(challengeScopes, "insufficient_scope", `The ${missing.join(" ")} scope is required for this MCP operation.`),
    };
  }
  return {
    ok: true as const,
    auth: { kind: "oauth", adminId: oauth.adminId, clientId: oauth.clientId, scopes: oauth.scopes } satisfies McpAuthContext,
  };
}

function previewTokenOperation(token: unknown): string | null {
  if (typeof token !== "string") return null;
  const encoded = token.split(".")[0];
  if (!encoded) return null;
  try {
    const decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as { operation?: unknown };
    return typeof decoded.operation === "string" ? decoded.operation : null;
  } catch {
    return null;
  }
}

function toolCallRequiredScope(name: string, args: Record<string, unknown> | null): WorkbenchScope {
  if (deleteTools.has(name)) return "workbench.delete";
  if (name === "preview_bulk_operation") {
    return deleteBulkOperations.has(String(args?.operation ?? "")) ? "workbench.delete" : "workbench.write";
  }
  if (name === "execute_bulk_operation") {
    const operation = previewTokenOperation(args?.previewToken);
    return operation && deleteBulkOperations.has(operation) ? "workbench.delete" : "workbench.write";
  }
  if (writeTools.has(name)) return "workbench.write";
  if (readTools.has(name)) return "workbench.read";
  // Fail closed for any unknown or unlisted tool name.
  return "workbench.delete";
}

function bodyRequiredScopes(body: unknown): WorkbenchScope[] {
  const messages = Array.isArray(body) ? body : [body];
  const scopes = new Set<WorkbenchScope>();
  for (const message of messages) {
    if (!message || typeof message !== "object") continue;
    const value = message as Record<string, unknown>;
    if (value.method !== "tools/call") continue;
    const params = value.params && typeof value.params === "object" ? value.params as Record<string, unknown> : null;
    const name = typeof params?.name === "string" ? params.name : "";
    const args = params?.arguments && typeof params.arguments === "object" ? params.arguments as Record<string, unknown> : null;
    scopes.add(toolCallRequiredScope(name, args));
  }
  if (scopes.size === 0) return ["workbench.read"];
  return WORKBENCH_SCOPES.filter((scope) => scopes.has(scope));
}

export async function requiredScopesForMcpRequest(request: Request): Promise<WorkbenchScope[]> {
  if (request.method !== "POST") return ["workbench.read"];
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) return ["workbench.read"];
    return bodyRequiredScopes(await request.clone().json());
  } catch {
    return ["workbench.read"];
  }
}

export async function requiredScopeForMcpRequest(request: Request): Promise<WorkbenchScope> {
  const scopes = await requiredScopesForMcpRequest(request);
  if (scopes.includes("workbench.delete")) return "workbench.delete";
  if (scopes.includes("workbench.write")) return "workbench.write";
  return "workbench.read";
}
