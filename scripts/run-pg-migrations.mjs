import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import pg from "pg";

const { Pool } = pg;

function loadDotEnvLocal(rootDir) {
  const envPath = path.join(rootDir, ".env.local");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

async function main() {
  const rootDir = process.cwd();
  loadDotEnvLocal(rootDir);

  const databaseUrl = (process.env.DATABASE_URL || "").trim();
  if (!databaseUrl) {
    console.error("ERROR: DATABASE_URL is not set. Refusing to run migrations.");
    process.exit(1);
  }

  let parsedHost = "unknown";
  let sslMode = "";
  try {
    const parsedUrl = new URL(databaseUrl);
    parsedHost = parsedUrl.hostname;
    sslMode = (parsedUrl.searchParams.get("sslmode") || "").trim().toLowerCase();
  } catch {
    console.error("ERROR: DATABASE_URL is not a valid URL.");
    process.exit(1);
  }

  const isLocalOrInternal =
    parsedHost === "127.0.0.1" ||
    parsedHost === "localhost" ||
    parsedHost === "::1" ||
    !parsedHost.includes(".");
  const disableSsl = isLocalOrInternal || sslMode === "disable";

  const migrationsDir = path.join(rootDir, "supabase", "migrations");
  if (!fs.existsSync(migrationsDir)) {
    console.error(`ERROR: Migrations directory not found: ${migrationsDir}`);
    process.exit(1);
  }

  const minPrefix = process.argv.includes("--all") ? "" : "20261120_";
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql") && f >= minPrefix)
    .sort();

  if (files.length === 0) {
    console.log("No matching migration files found.");
    return;
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: disableSsl ? false : { rejectUnauthorized: false },
  });

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        sha256_hex TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const appliedRes = await pool.query(
      "SELECT filename, sha256_hex FROM schema_migrations"
    );
    const appliedMap = new Map(
      appliedRes.rows.map((r) => [r.filename, r.sha256_hex])
    );

    for (const filename of files) {
      const fullPath = path.join(migrationsDir, filename);
      const sql = fs.readFileSync(fullPath, "utf8");
      const sha256Hex = crypto.createHash("sha256").update(sql).digest("hex");

      const existingHash = appliedMap.get(filename);
      if (existingHash) {
        if (existingHash !== sha256Hex) {
          throw new Error(
            `Checksum mismatch for already-applied migration ${filename}`
          );
        }
        console.log(`SKIP (already applied): ${filename}`);
        continue;
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query(
          "INSERT INTO schema_migrations (filename, sha256_hex) VALUES ($1, $2)",
          [filename, sha256Hex]
        );
        await client.query("COMMIT");
        console.log(`APPLIED: ${filename}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }

    console.log(`Migration run complete on host ${parsedHost}.`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
