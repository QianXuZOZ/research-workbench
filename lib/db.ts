import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const globalForDb = globalThis as unknown as { workbenchSqlite?: Database.Database; workbenchMigrated?: boolean };

const isBuildPhase = process.env.NEXT_PHASE === "phase-production-build" && !process.env.DATABASE_PATH;
const databasePath = isBuildPhase
  ? ":memory:"
  : path.resolve(process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "workbench.db"));

if (!isBuildPhase) {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
}

export const sqlite = globalForDb.workbenchSqlite ?? new Database(databasePath);
sqlite.pragma("foreign_keys = ON");
if (!isBuildPhase) {
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
}

if (!globalForDb.workbenchMigrated) {
  sqlite.exec("CREATE TABLE IF NOT EXISTS app_migrations (tag TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)");
  const migrationDir = path.join(process.cwd(), "drizzle");
  const migrations = fs.readdirSync(migrationDir).filter((name) => name.endsWith(".sql")).sort();
  for (const filename of migrations) {
    const tag = filename.replace(/\.sql$/, "");
    const sql = fs.readFileSync(path.join(migrationDir, filename), "utf8");
    sqlite.transaction(() => {
      const applied = sqlite.prepare("SELECT 1 FROM app_migrations WHERE tag = ?").get(tag);
      if (!applied) {
        sqlite.exec(sql);
        sqlite.prepare("INSERT INTO app_migrations (tag, applied_at) VALUES (?, ?)").run(tag, new Date().toISOString());
      }
    }).immediate();
  }
  globalForDb.workbenchMigrated = true;
}

globalForDb.workbenchSqlite = sqlite;

export const databaseFile = databasePath;
