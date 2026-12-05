import { oauthProtectedResourceMetadata } from "@/lib/oauth";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(oauthProtectedResourceMetadata(), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "OAuth is not configured" }, { status: 503 });
  }
}
