import { NextRequest } from "next/server";
import { getAllSettings, saveAppSettings, settingsPatchSchema } from "@/lib/app-settings";
import { requireApiSession } from "@/lib/security";
import { jsonError } from "@/lib/utils";

export async function GET() {
  const auth = await requireApiSession(undefined, { allowMustChangePassword: true });
  if ("response" in auth) return auth.response;
  return Response.json({
    settings: getAllSettings(),
    user: { email: auth.session.email, mustChangePassword: auth.session.mustChangePassword },
  });
}

export async function PATCH(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const parsed = settingsPatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "设置内容无效", 400, "VALIDATION_ERROR");
  saveAppSettings(parsed.data);
  return Response.json({ ok: true });
}
