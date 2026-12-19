import { NextRequest } from "next/server";
import { listActiveOAuthConnections, revokeOAuthConnections } from "@/lib/oauth";
import { requireApiSession } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireApiSession(undefined, { allowMustChangePassword: true });
  if ("response" in auth) return auth.response;
  return Response.json({ items: listActiveOAuthConnections(auth.session.id) });
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const id = request.nextUrl.searchParams.get("id");
  return Response.json(revokeOAuthConnections(auth.session.id, id));
}
