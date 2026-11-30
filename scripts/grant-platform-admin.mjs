import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import pg from "pg";

const { Pool } = pg;

function loadDotEnvLocal(rootDir) {
  const envPath = path.join(rootDir, ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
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

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const cur = argv[i];
    if (cur.startsWith("--")) {
      const key = cur.slice(2);
      const val = argv[i + 1];
      if (!val || val.startsWith("--")) {
        throw new Error(`Missing value for --${key}`);
      }
      args[key] = val;
      i += 1;
    }
  }
  return args;
}

function normalizePhone(raw) {
  let cleaned = String(raw || "").replace(/[\s.\-()]/g, "");
  if (cleaned.startsWith("+")) return cleaned;
  if (cleaned.startsWith("0")) return `+84${cleaned.slice(1)}`;
  if (cleaned.startsWith("84")) return `+${cleaned}`;
  return `+84${cleaned}`;
}

async function main() {
  const rootDir = process.cwd();
  loadDotEnvLocal(rootDir);

  const databaseUrl = (process.env.DATABASE_URL || "").trim();
  if (!databaseUrl) {
    console.error("ERROR: DATABASE_URL is required to run grant-platform-admin CLI.");
    process.exit(1);
  }

  const args = parseArgs(process.argv.slice(2));
  const userId = (args["user-id"] || "").trim();
  const phone = (args.phone || "").trim();
  const reason = (args.reason || "").trim();

  if (!userId || !phone || !reason) {
    console.error(
      "Usage: node scripts/grant-platform-admin.mjs --user-id <id> --phone <phone> --reason <reason>"
    );
    process.exit(1);
  }

  const phoneNormalized = normalizePhone(phone);
  let isLocal = false;
  try {
    const host = new URL(databaseUrl).hostname;
    isLocal = host === "127.0.0.1" || host === "localhost" || host === "::1";
  } catch {
    console.error("ERROR: Invalid DATABASE_URL.");
    process.exit(1);
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query(
      `SELECT id, phone_normalized, platform_role, status FROM users WHERE id = $1 AND phone_normalized = $2 FOR UPDATE`,
      [userId, phoneNormalized]
    );
    if (found.rows.length === 0) {
      throw new Error(
        `No user matched both user_id=${userId} and phone_normalized=${phoneNormalized}`
      );
    }

    const nowIso = new Date().toISOString();
    await client.query(
      `UPDATE users SET platform_role = 'PLATFORM_ADMIN', updated_at = $2 WHERE id = $1`,
      [userId, nowIso]
    );

    const auditId = `aud_${crypto.randomUUID()}`;
    await client.query(
      `INSERT INTO audit_logs (id, actor_user_id, actor_scope_id, action, target_type, target_id, reason, metadata, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
      [
        auditId,
        userId,
        `actor_${userId}`,
        "CLI_GRANT_PLATFORM_ADMIN",
        "USER",
        userId,
        reason,
        JSON.stringify({ phone_normalized: phoneNormalized, via: "cli" }),
        nowIso,
      ]
    );

    await client.query("COMMIT");
    console.log(
      JSON.stringify({
        success: true,
        user_id: userId,
        phone_normalized: phoneNormalized,
        platform_role: "PLATFORM_ADMIN",
        audit_id: auditId,
      })
    );
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("grant-platform-admin failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
