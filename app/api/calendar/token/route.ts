import { NextRequest } from "next/server";
import { getCalendarToken, revokeCalendarToken, rotateCalendarToken } from "@/lib/app-settings";
import { requireApiSession } from "@/lib/security";

export async function GET() {
  const auth = await requireApiSession(undefined, { allowMustChangePassword: true });
  if ("response" in auth) return auth.response;
  return Response.json({ token: getCalendarToken() });
}

export async function POST(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const token = rotateCalendarToken();
  return Response.json({ token });
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  revokeCalendarToken();
  return Response.json({ token: null });
}
