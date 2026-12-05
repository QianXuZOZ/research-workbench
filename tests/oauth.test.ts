import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "research-workbench-oauth-"));
process.env.DATABASE_PATH = path.join(tempDir, "workbench.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");
process.env.MCP_PUBLIC_ORIGIN = "https://lab.example.test";
process.env.MCP_ACCESS_TOKEN = "s".repeat(48);

function challenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

describe("MCP OAuth 2.1 PKCE", () => {
  let adminId = "";

  beforeAll(async () => {
    fs.mkdirSync(process.env.UPLOAD_DIR!, { recursive: true });
    const { sqlite } = await import("../lib/db");
    adminId = crypto.randomUUID();
    const now = new Date().toISOString();
    sqlite.prepare("INSERT INTO admins (id,email,password_hash,must_change_password,created_at,updated_at) VALUES (?,?,?,0,?,?)")
      .run(adminId, "researcher@example.test", "unused-test-hash", now, now);
  });

  afterAll(async () => {
    const { sqlite } = await import("../lib/db");
    sqlite.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("publishes MCP OAuth metadata with PKCE S256 and CIMD", async () => {
    const { oauthAuthorizationServerMetadata, oauthProtectedResourceMetadata } = await import("../lib/oauth");
    const auth = oauthAuthorizationServerMetadata();
    const resource = oauthProtectedResourceMetadata();
    expect(auth.issuer).toBe("https://lab.example.test");
    expect(auth.code_challenge_methods_supported).toContain("S256");
    expect(auth.client_id_metadata_document_supported).toBe(true);
    expect(auth.token_endpoint_auth_methods_supported).toEqual(["none"]);
    expect(auth.scopes_supported).toContain("workbench.delete");
    expect(resource.resource).toBe("https://lab.example.test/mcp");
    expect(resource.authorization_servers).toEqual(["https://lab.example.test"]);
    expect(resource.scopes_supported).toContain("workbench.delete");
  });

  it("accepts the exact pre-registered ChatGPT client when metadata fetch is unavailable", async () => {
    const { validateClientMetadata } = await import("../lib/oauth");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network unavailable"));
    try {
      await expect(validateClientMetadata(
        "https://chatgpt.com/oauth/client.json",
        "https://chatgpt.com/connector_platform_oauth_redirect",
      )).resolves.toEqual({
        clientId: "https://chatgpt.com/oauth/client.json",
        redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect",
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("rejects a redirect absent from the ChatGPT client metadata", async () => {
    const { validateClientMetadata } = await import("../lib/oauth");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      client_id: "https://chatgpt.com/oauth/client.json",
      redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
      token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
      grant_types: ["authorization_code", "refresh_token"],
    }), { status: 200 }));
    try {
      await expect(validateClientMetadata(
        "https://chatgpt.com/oauth/client.json",
        "https://chatgpt.com/connector/oauth/unexpected",
      )).rejects.toThrow("invalid_redirect_uri");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("exchanges a one-time authorization code for access and refresh tokens", async () => {
    const { createAuthorizationCode, exchangeAuthorizationCode, parseAuthorizationRequest, validateOAuthAccessToken } = await import("../lib/oauth");
    const verifier = "v".repeat(64);
    const params = new URLSearchParams({
      response_type: "code",
      client_id: "https://chatgpt.com/oauth/client.json",
      redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
      code_challenge: challenge(verifier),
      code_challenge_method: "S256",
      resource: "https://lab.example.test/mcp",
      scope: "workbench.read workbench.write",
      state: "test-state",
    });
    const request = parseAuthorizationRequest(params);
    const code = createAuthorizationCode(adminId, request);
    const token = exchangeAuthorizationCode({
      code,
      clientId: request.clientId,
      redirectUri: request.redirectUri,
      codeVerifier: verifier,
      resource: request.resource,
    });
    expect(token.access_token).toMatch(/^rw_at_/);
    expect(token.refresh_token).toMatch(/^rw_rt_/);
    expect(token.scope).toContain("workbench.write");
    const access = validateOAuthAccessToken(token.access_token);
    expect(access?.adminId).toBe(adminId);
    expect(access?.resource).toBe("https://lab.example.test/mcp");

    expect(() => exchangeAuthorizationCode({
      code,
      clientId: request.clientId,
      redirectUri: request.redirectUri,
      codeVerifier: verifier,
      resource: request.resource,
    })).toThrow("invalid_grant");
  });

  it("rotates refresh tokens and invalidates the previous access grant", async () => {
    const { createAuthorizationCode, exchangeAuthorizationCode, parseAuthorizationRequest, rotateRefreshToken, validateOAuthAccessToken } = await import("../lib/oauth");
    const verifier = "x".repeat(64);
    const request = parseAuthorizationRequest(new URLSearchParams({
      response_type: "code",
      client_id: "https://chatgpt.com/oauth/client.json",
      redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
      code_challenge: challenge(verifier),
      code_challenge_method: "S256",
      resource: "https://lab.example.test/mcp",
      scope: "workbench.read",
    }));
    const first = exchangeAuthorizationCode({
      code: createAuthorizationCode(adminId, request),
      clientId: request.clientId,
      redirectUri: request.redirectUri,
      codeVerifier: verifier,
      resource: request.resource,
    });
    const second = rotateRefreshToken({ refreshToken: first.refresh_token, clientId: request.clientId, resource: request.resource });
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(validateOAuthAccessToken(first.access_token)).toBeNull();
    expect(validateOAuthAccessToken(second.access_token)?.scopes).toContain("workbench.read");
    expect(() => rotateRefreshToken({ refreshToken: first.refresh_token, clientId: request.clientId, resource: request.resource })).toThrow("invalid_grant");
  });

  it("keeps static Codex bearer auth and separates OAuth write and delete scopes", async () => {
    const [{ authorizeMcpRequest, requiredScopesForMcpRequest }, { createAuthorizationCode, exchangeAuthorizationCode, parseAuthorizationRequest }, { makePreviewToken }] = await Promise.all([
      import("../lib/mcp-auth"),
      import("../lib/oauth"),
      import("../lib/mcp-server"),
    ]);
    const staticRequest = new Request("https://lab.example.test/mcp", { headers: { authorization: "Bearer " + "s".repeat(48) } });
    expect(authorizeMcpRequest(staticRequest, "workbench.write").ok).toBe(true);
    expect(authorizeMcpRequest(staticRequest, "workbench.delete").ok).toBe(true);

    const verifier = "z".repeat(64);
    const authRequest = parseAuthorizationRequest(new URLSearchParams({
      response_type: "code",
      client_id: "https://chatgpt.com/oauth/client.json",
      redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
      code_challenge: challenge(verifier),
      code_challenge_method: "S256",
      resource: "https://lab.example.test/mcp",
      scope: "workbench.read",
    }));
    const token = exchangeAuthorizationCode({
      code: createAuthorizationCode(adminId, authRequest),
      clientId: authRequest.clientId,
      redirectUri: authRequest.redirectUri,
      codeVerifier: verifier,
      resource: authRequest.resource,
    });
    const oauthRequest = new Request("https://lab.example.test/mcp", { headers: { authorization: "Bearer " + token.access_token } });
    expect(authorizeMcpRequest(oauthRequest, "workbench.read").ok).toBe(true);
    const denied = authorizeMcpRequest(oauthRequest, "workbench.write");
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.response.status).toBe(401);
      expect(denied.response.headers.get("www-authenticate")).toContain("insufficient_scope");
    }

    // Write-only token (read + write) must NOT be allowed to call delete tools or delete bulk ops
    const writeVerifier = "w".repeat(64);
    const writeAuthRequest = parseAuthorizationRequest(new URLSearchParams({
      response_type: "code",
      client_id: "https://chatgpt.com/oauth/client.json",
      redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
      code_challenge: challenge(writeVerifier),
      code_challenge_method: "S256",
      resource: "https://lab.example.test/mcp",
      scope: "workbench.read workbench.write",
    }));
    const writeToken = exchangeAuthorizationCode({
      code: createAuthorizationCode(adminId, writeAuthRequest),
      clientId: writeAuthRequest.clientId,
      redirectUri: writeAuthRequest.redirectUri,
      codeVerifier: writeVerifier,
      resource: writeAuthRequest.resource,
    });
    const writeHeaders = { authorization: "Bearer " + writeToken.access_token, "content-type": "application/json" };
    expect(authorizeMcpRequest(new Request("https://lab.example.test/mcp", { headers: writeHeaders }), "workbench.write").ok).toBe(true);

    const deletePreviewToken = makePreviewToken("delete_records", { type: "papers", items: [] });
    const deniedCalls = [
      { jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "delete_record", arguments: {} } },
      { jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "preview_bulk_operation", arguments: { operation: "delete_records" } } },
      { jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "execute_bulk_operation", arguments: { previewToken: deletePreviewToken } } },
      [
        { jsonrpc: "2.0", id: 13, method: "tools/call", params: { name: "create_task", arguments: {} } },
        { jsonrpc: "2.0", id: 14, method: "tools/call", params: { name: "delete_record", arguments: {} } },
      ],
    ];
    for (const payload of deniedCalls) {
      const req = new Request("https://lab.example.test/mcp", { method: "POST", headers: writeHeaders, body: JSON.stringify(payload) });
      const scopes = await requiredScopesForMcpRequest(req);
      expect(scopes).toContain("workbench.delete");
      const res = authorizeMcpRequest(req, scopes);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.response.status).toBe(401);
        const www = res.response.headers.get("www-authenticate") ?? "";
        expect(www).toContain("insufficient_scope");
        expect(www).toContain("workbench.read");
        expect(www).toContain("workbench.write");
        expect(www).toContain("workbench.delete");
      }
    }

    // Token with workbench.read + workbench.write + workbench.delete passes all delete calls and mixed batches
    const fullVerifier = "d".repeat(64);
    const fullAuthRequest = parseAuthorizationRequest(new URLSearchParams({
      response_type: "code",
      client_id: "https://chatgpt.com/oauth/client.json",
      redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
      code_challenge: challenge(fullVerifier),
      code_challenge_method: "S256",
      resource: "https://lab.example.test/mcp",
      scope: "workbench.read workbench.write workbench.delete",
    }));
    const fullToken = exchangeAuthorizationCode({
      code: createAuthorizationCode(adminId, fullAuthRequest),
      clientId: fullAuthRequest.clientId,
      redirectUri: fullAuthRequest.redirectUri,
      codeVerifier: fullVerifier,
      resource: fullAuthRequest.resource,
    });
    const fullHeaders = { authorization: "Bearer " + fullToken.access_token, "content-type": "application/json" };
    for (const payload of deniedCalls) {
      const req = new Request("https://lab.example.test/mcp", { method: "POST", headers: fullHeaders, body: JSON.stringify(payload) });
      const scopes = await requiredScopesForMcpRequest(req);
      expect(authorizeMcpRequest(req, scopes).ok).toBe(true);
    }
  });

  it("allows ChatGPT OAuth redirect in CSP form-action on authorize routes", async () => {
    const { default: nextConfig } = await import("../next.config");
    const rules = await nextConfig.headers!();
    const defaultRule = rules.find((r) => r.source === "/((?!api/attachments/).*)");
    const consentRule = rules.find((r) => r.source === "/oauth/authorize");
    const consentApiRule = rules.find((r) => r.source === "/api/oauth/authorize");
    const attachmentRule = rules.find((r) => r.source === "/api/attachments/:id");

    const defaultCsp = defaultRule?.headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    const consentCsp = consentRule?.headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    const consentApiCsp = consentApiRule?.headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    const attachmentCsp = attachmentRule?.headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";

    expect(defaultCsp).toContain("form-action 'self'");
    expect(consentCsp).toContain("form-action 'self' https://chatgpt.com");
    expect(consentApiCsp).toContain("form-action 'self' https://chatgpt.com");
    expect(attachmentCsp).toContain("frame-ancestors 'self'");
  });
});
