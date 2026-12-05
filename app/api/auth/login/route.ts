import { NextRequest } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { authenticate, createSession } from "@/lib/auth";
import { sqlite } from "@/lib/db";
import { checkTrustedOrigin, loginAttemptKeys } from "@/lib/security";
import { jsonError, nowIso } from "@/lib/utils";

const inputSchema = z.object({ email: z.email(), password: z.string().min(1).max(500) });

const IP_EMAIL_THRESHOLD = 5;
const EMAIL_THRESHOLD = 10;

export async function POST(request: NextRequest) {
  const originError = checkTrustedOrigin(request);
  if (originError) return originError;

  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("请输入有效的邮箱和密码", 400, "VALIDATION_ERROR");

  const { ipEmailKey, emailKey } = loginAttemptKeys(request, parsed.data.email);
  const ipAttempt = sqlite.prepare("SELECT failed_count, blocked_until FROM login_attempts WHERE key = ?").get(ipEmailKey) as { failed_count: number; blocked_until: string | null } | undefined;
  const emailAttempt = sqlite.prepare("SELECT failed_count, blocked_until FROM login_attempts WHERE key = ?").get(emailKey) as { failed_count: number; blocked_until: string | null } | undefined;
  const nowMs = Date.now();
  if (
    (ipAttempt?.blocked_until && new Date(ipAttempt.blocked_until).getTime() > nowMs) ||
    (emailAttempt?.blocked_until && new Date(emailAttempt.blocked_until).getTime() > nowMs)
  ) {
    return jsonError("登录尝试过多，请稍后再试", 429, "LOGIN_THROTTLED");
  }

  const admin = await authenticate(parsed.data.email, parsed.data.password);
  if (!admin) {
    const upsert = sqlite.prepare(`INSERT INTO login_attempts (key, failed_count, blocked_until, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET failed_count = excluded.failed_count, blocked_until = excluded.blocked_until, updated_at = excluded.updated_at`);
    const now = nowIso();
    sqlite.transaction(() => {
      const nextIpCount = (ipAttempt?.failed_count ?? 0) + 1;
      const ipBlocked = nextIpCount >= IP_EMAIL_THRESHOLD ? new Date(nowMs + Math.min(15, nextIpCount - IP_EMAIL_THRESHOLD + 1) * 60_000).toISOString() : null;
      upsert.run(ipEmailKey, nextIpCount, ipBlocked, now);

      const nextEmailCount = (emailAttempt?.failed_count ?? 0) + 1;
      const emailBlocked = nextEmailCount >= EMAIL_THRESHOLD ? new Date(nowMs + Math.min(15, nextEmailCount - EMAIL_THRESHOLD + 1) * 60_000).toISOString() : null;
      upsert.run(emailKey, nextEmailCount, emailBlocked, now);
    })();
    logActivity("login_failed", `登录失败尝试：${parsed.data.email}`, "auth");
    return jsonError("邮箱或密码不正确", 401, "INVALID_CREDENTIALS");
  }

  sqlite.transaction(() => {
    sqlite.prepare("DELETE FROM login_attempts WHERE key IN (?, ?)").run(ipEmailKey, emailKey);
  })();
  const csrfToken = await createSession(String(admin.id));
  logActivity("login", `登录工作台：${String(admin.email)}`, "auth", String(admin.id));
  return Response.json({ user: { email: admin.email, mustChangePassword: Boolean(admin.must_change_password) }, csrfToken });
}
