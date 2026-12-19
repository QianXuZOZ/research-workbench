import type { NextRequest } from "next/server";
import { getSession, secureCompare, type SessionUser } from "@/lib/auth";
import { jsonError } from "@/lib/utils";

export type SessionCheckOptions = {
  allowMustChangePassword?: boolean;
};

export function checkTrustedOrigin(request: NextRequest): Response | null {
  const origin = request.headers.get("origin");
  const trusted = process.env.TRUSTED_ORIGIN?.trim();
  if (trusted && origin && origin !== trusted) {
    return jsonError("请求来源不受信任", 403, "ORIGIN_REJECTED");
  }
  return null;
}

export function evaluateSessionPolicy(
  session: SessionUser | null,
  request?: NextRequest,
  options?: SessionCheckOptions,
): Response | null {
  if (!session) return jsonError("请先登录", 401, "UNAUTHORIZED");
  if (request && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    const originError = checkTrustedOrigin(request);
    if (originError) return originError;
    const csrf = request.headers.get("x-csrf-token") ?? "";
    if (!secureCompare(csrf, session.csrfToken)) {
      return jsonError("页面校验已失效，请刷新后重试", 403, "CSRF_REJECTED");
    }
  }
  if (session.mustChangePassword && !options?.allowMustChangePassword) {
    return jsonError("首次登录请先修改初始密码", 403, "PASSWORD_CHANGE_REQUIRED");
  }
  return null;
}

export async function requireApiSession(request?: NextRequest, options?: SessionCheckOptions) {
  const session = await getSession();
  const denied = evaluateSessionPolicy(session, request, options);
  if (denied) return { response: denied } as const;
  return { session: session! } as const;
}

export function extractClientIp(request: NextRequest): string {
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded.split(",").map((part) => part.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return "local";
}

export function loginAttemptKeys(request: NextRequest, email: string) {
  const normalizedEmail = email.toLowerCase();
  return {
    ipEmailKey: `ip_email:${extractClientIp(request)}:${normalizedEmail}`,
    emailKey: `email:${normalizedEmail}`,
  };
}
