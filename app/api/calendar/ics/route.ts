import { timingSafeEqual } from "node:crypto";
import { NextRequest } from "next/server";
import { getCalendarToken, getWorkbenchName } from "@/lib/app-settings";
import { getSession } from "@/lib/auth";
import { buildCalendarIcs, collectWorkbenchCalendarEvents } from "@/lib/ics";
import { jsonError } from "@/lib/utils";

function tokensMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length > 0 && bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export async function GET(request: NextRequest) {
  const provided = request.nextUrl.searchParams.get("token")?.trim() ?? "";
  const stored = getCalendarToken();

  let authorized = Boolean(stored && provided && tokensMatch(provided, stored));
  if (!authorized) {
    const session = await getSession();
    authorized = Boolean(session);
  }
  if (!authorized) {
    return jsonError("未登录或日历订阅令牌无效", 401, "UNAUTHORIZED");
  }

  const calName = `${getWorkbenchName()} · 科研日程`;
  const ics = buildCalendarIcs(collectWorkbenchCalendarEvents(), calName);

  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="research-workbench.ics"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
