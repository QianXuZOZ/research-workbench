import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-security-"));
process.env.DATABASE_PATH = path.join(tempDir, "workbench.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");
process.env.EXPORT_DIR = path.join(tempDir, "exports");

afterAll(async () => {
  const { sqlite } = await import("@/lib/db");
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("security, auth, and XSS-safe search", () => {
  it("extracts client IP safely without trusting spoofed X-Forwarded-For prefix", async () => {
    const { extractClientIp, loginAttemptKeys } = await import("@/lib/security");
    const spoofed = new NextRequest("https://example.test/api/auth/login", {
      headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.9" },
    });
    expect(extractClientIp(spoofed)).toBe("203.0.113.9");

    const withRealIp = new NextRequest("https://example.test/api/auth/login", {
      headers: { "x-real-ip": "198.51.100.4", "x-forwarded-for": "1.2.3.4, 203.0.113.9" },
    });
    expect(extractClientIp(withRealIp)).toBe("198.51.100.4");

    const keys = loginAttemptKeys(withRealIp, "User@Example.com");
    expect(keys.ipEmailKey).toBe("ip_email:198.51.100.4:user@example.com");
    expect(keys.emailKey).toBe("email:user@example.com");
  });

  it("initializes admin idempotently and enforces password rules", async () => {
    const { ensureAdmin, authenticate } = await import("@/lib/auth");
    const { sqlite } = await import("@/lib/db");
    process.env.ADMIN_EMAIL = "admin@example.com";
    process.env.ADMIN_INITIAL_PASSWORD = "StrongInitialPassword!123";

    await Promise.all([ensureAdmin(), ensureAdmin()]);
    const count = (sqlite.prepare("SELECT COUNT(*) AS count FROM admins").get() as { count: number }).count;
    expect(count).toBe(1);
    expect(await authenticate("admin@example.com", "StrongInitialPassword!123")).not.toBeNull();
    expect(await authenticate("admin@example.com", "wrong-password")).toBeNull();
  });

  it("neutralizes XSS payloads and escapes SQL LIKE wildcards in search", async () => {
    const { createRecord } = await import("@/lib/services/records");
    const { searchIndexHits } = await import("@/lib/search");
    const { searchWorkspace } = await import("@/lib/workspace-search");

    createRecord("literature", {
      title: "100% Grid_Fault Analysis",
      abstract: "<img src=x onerror=alert(1)> transient protection benchmark",
      notes: "percent_%_literal",
    });

    const ftsHits = searchIndexHits("onerror");
    expect(ftsHits.length).toBeGreaterThanOrEqual(1);
    const hit = ftsHits[0];
    expect(hit.snippet).not.toContain("<mark>");
    expect(hit.snippet).not.toContain("</mark>");
    expect(hit.segments.some((seg) => seg.highlight && seg.text.toLowerCase().includes("onerror"))).toBe(true);
    expect(hit.segments.map((seg) => seg.text).join("")).toContain("<img src=x onerror=alert(1)>");

    const wsHits = searchWorkspace("onerror");
    expect(wsHits.length).toBeGreaterThanOrEqual(1);
    expect(wsHits[0].snippet).not.toContain("<mark>");
    expect(wsHits[0].segments.some((seg) => seg.highlight && seg.text.toLowerCase().includes("onerror"))).toBe(true);

    const shortWildcardHits = searchIndexHits("_%");
    expect(shortWildcardHits.some((item) => item.title.includes("100% Grid_Fault"))).toBe(true);
    expect(searchIndexHits("__nonexistent__")).toEqual([]);
  });
});
