import { NextRequest } from "next/server";
import { requireApiSession } from "@/lib/security";
import { searchWorkspace } from "@/lib/workspace-search";

export async function GET(request: NextRequest) {
  const auth = await requireApiSession();
  if ("response" in auth) return auth.response;
  const q = request.nextUrl.searchParams.get("q") ?? "";
  return Response.json({ items: searchWorkspace(q, 20) });
}
