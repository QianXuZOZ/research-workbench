import type { NextRequest } from "next/server";
import { getSession, secureCompare } from "@/lib/auth";
import { jsonError } from "@/lib/utils";

export function checkTrustedOrigin(request: NextRequest): Response | null {
  const origin = request.headers.get("origin");
  const trusted = process.env.TRUSTED_ORIGIN?.trim();
  if (trusted && origin && origin !== trusted) {
    return jsonError("请求来源不受信任", 403, "ORIGIN_REJECTED");
  }
  return null;
}

export async function requireApiSession(request?: NextRequest) {
  const session = await getSession();
  if (!session) return { response: jsonError("请先登录", 401, "UNAUTHORIZED") } as const;
  if (request && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    const originError = checkTrustedOrigin(request);
    if (originError) return { response: originError } as const;
    const csrf = request.headers.get("x-csrf-token") ?? "";
    if (!secureCompare(csrf, session.csrfToken)) return { response: jsonError("页面校验已失效，请刷新后重试", 403, "CSRF_REJECTED") } as const;
  }
  return { session } as const;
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
