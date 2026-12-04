import fs from "node:fs";
import path from "node:path";
import { createBackupFile } from "@/lib/backup";
import { requireApiSession } from "@/lib/security";

export const dynamic = "force-dynamic";

function sweepOldExports(exportDir: string) {
  try {
    if (!fs.existsSync(exportDir)) return;
    const cutoff = Date.now() - 3600_000;
    for (const name of fs.readdirSync(exportDir)) {
      if (!name.endsWith(".zip")) continue;
      const target = path.join(exportDir, name);
      try {
        const stat = fs.statSync(target);
        if (stat.isFile() && stat.mtimeMs < cutoff) fs.rmSync(target, { force: true });
      } catch {
        // Best effort cleanup.
      }
    }
  } catch {
    // Best effort cleanup.
  }
}

export async function GET() {
  const auth = await requireApiSession();
  if ("response" in auth) return auth.response;
  const name = `research-workbench-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`;
  const exportDir = path.resolve(process.env.EXPORT_DIR ?? path.join(process.cwd(), "data", "exports"));
  sweepOldExports(exportDir);
  const filePath = path.join(exportDir, name);
  await createBackupFile(filePath);
  const stat = fs.statSync(filePath);
  const nodeStream = fs.createReadStream(filePath);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    fs.rmSync(filePath, { force: true });
  };

  const webStream = new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream.on("data", (chunk) => controller.enqueue(typeof chunk === "string" ? Buffer.from(chunk) : new Uint8Array(chunk)));
      nodeStream.on("end", () => {
        controller.close();
        cleanup();
      });
      nodeStream.on("error", (err) => {
        controller.error(err);
        cleanup();
      });
    },
    cancel() {
      nodeStream.destroy();
      cleanup();
    },
  });

  return new Response(webStream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Length": String(stat.size),
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
