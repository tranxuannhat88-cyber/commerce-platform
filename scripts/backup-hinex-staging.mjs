import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const DEFAULT_BACKUP_ROOT = "E:\\Ai\\backups\\hinex-staging";
export const DEFAULT_RETENTION_DAYS = 14;
export const CORE_SNAPSHOT_TABLES = [
  "users",
  "auth_sessions",
  "password_reset_tokens",
  "audit_logs",
  "seller_profiles",
  "organizations",
  "organization_members",
  "stores",
  "categories",
  "collections",
  "shipping_methods",
  "shipping_zones",
  "template_licenses",
  "products",
  "warehouses",
  "inventory_items",
  "inventory_movements",
  "offers",
  "guest_identities",
  "parties",
  "requests",
  "quotations",
  "quotation_versions",
  "orders",
  "payment_accounts",
  "ledger",
  "expenses",
  "idempotency_records",
  "subscriptions",
  "billing_orders",
  "billing_invoices",
  "reviews",
  "review_reports",
  "actor_review_stats",
  "review_invitations",
  "media_assets",
  "buyer_carts",
];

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

export function sha256Buffer(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

export function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}

export function formatDateStamp(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatTimestampStamp(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${formatDateStamp(date)}_${hh}${mm}${ss}`;
}

function appendStatusLog(backupRoot, line) {
  fs.mkdirSync(backupRoot, { recursive: true });
  const logPath = path.join(backupRoot, "backup-status.log");
  fs.appendFileSync(logPath, `${new Date().toISOString()} ${line}\n`, "utf8");
}

function readBackupStatus(backupRoot) {
  const statusPath = path.join(backupRoot, "backup-status.json");
  if (!fs.existsSync(statusPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(statusPath, "utf8"));
  } catch {
    return null;
  }
}

function writeBackupStatus(backupRoot, payload) {
  fs.mkdirSync(backupRoot, { recursive: true });
  const statusPath = path.join(backupRoot, "backup-status.json");
  const tmpPath = `${statusPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
  fs.renameSync(tmpPath, statusPath);
}

/**
 * Condition 3C: Check if scheduled daily runs were missed (e.g. machine was powered off).
 * Does NOT fabricate a FAILED entry while powered off; detects gap on startup and triggers catch-up.
 */
export function checkMissedRuns({
  backupRoot,
  now = new Date(),
  expectedIntervalHours = 24,
}) {
  const prev = readBackupStatus(backupRoot);
  if (!prev || !prev.last_successful_backup_at) {
    return {
      missed: false,
      status: "INITIAL_RUN",
      rpo24hMet: false,
      daysMissed: 0,
      lastSuccessfulAt: null,
      message: "No previous successful backup recorded; RPO 24h not yet met until initial backup completes.",
    };
  }

  const lastAt = new Date(prev.last_successful_backup_at);
  if (Number.isNaN(lastAt.getTime())) {
    return {
      missed: false,
      status: "INITIAL_RUN",
      rpo24hMet: false,
      daysMissed: 0,
      lastSuccessfulAt: null,
      message: "Previous timestamp invalid; RPO 24h not met, running fresh backup.",
    };
  }

  const elapsedMs = now.getTime() - lastAt.getTime();
  const elapsedHours = elapsedMs / (1000 * 60 * 60);
  const lastDateStr = formatDateStamp(lastAt);
  const todayStr = formatDateStamp(now);
  const dayDiff = Math.floor(
    (Date.parse(`${todayStr}T00:00:00Z`) - Date.parse(`${lastDateStr}T00:00:00Z`)) /
      (1000 * 60 * 60 * 24)
  );

  const rpo24hMet = elapsedHours <= expectedIntervalHours;
  const isMissed = elapsedHours > expectedIntervalHours || dayDiff > 1;
  if (isMissed) {
    const daysMissed = Math.max(1, dayDiff - 1);
    const message = `MISSED_RUN_DETECTED: last_successful=${prev.last_successful_backup_at}, elapsed_hours=${elapsedHours.toFixed(1)}, days_missed=${daysMissed}. RPO 24h not met for missed window; executing catch-up backup.`;
    appendStatusLog(backupRoot, message);
    return {
      missed: true,
      status: "MISSED_RUN_DETECTED",
      rpo24hMet: false,
      daysMissed,
      elapsedHours: Number(elapsedHours.toFixed(2)),
      lastSuccessfulAt: prev.last_successful_backup_at,
      message,
    };
  }

  return {
    missed: false,
    status: "ON_SCHEDULE",
    rpo24hMet,
    daysMissed: 0,
    elapsedHours: Number(elapsedHours.toFixed(2)),
    lastSuccessfulAt: prev.last_successful_backup_at,
    message: "Backup schedule is up to date.",
  };
}

/**
 * Verify db.dump, manifest.json, and 100% of referenced storage files + SHA-256 checksums.
 */
export function verifyBackupDirectory(backupDir) {
  const manifestPath = path.join(backupDir, "manifest.json");
  const dumpPath = path.join(backupDir, "db.dump");
  const storageRoot = path.join(backupDir, "storage-files");

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing manifest.json in ${backupDir}`);
  }
  if (!fs.existsSync(dumpPath)) {
    throw new Error(`Missing db.dump in ${backupDir}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (!Array.isArray(manifest.media_assets)) {
    throw new Error("Invalid manifest.json: media_assets must be an array");
  }

  if (manifest.db_dump_sha256) {
    const actualDumpHash = sha256File(dumpPath);
    if (actualDumpHash !== manifest.db_dump_sha256) {
      throw new Error(
        `db.dump SHA-256 mismatch: expected ${manifest.db_dump_sha256}, got ${actualDumpHash}`
      );
    }
  }

  if (
    typeof manifest.total_media_assets === "number" &&
    manifest.total_media_assets !== manifest.media_assets.length
  ) {
    throw new Error(
      `Manifest count mismatch: total_media_assets=${manifest.total_media_assets}, actual=${manifest.media_assets.length}`
    );
  }

  let verifiedFiles = 0;
  for (const asset of manifest.media_assets) {
    if (!asset.storage_bucket || !asset.storage_path || !asset.sha256_hex) {
      throw new Error(`Invalid media_assets entry in manifest: ${asset.id || "unknown"}`);
    }
    const relPath = path.join(asset.storage_bucket, ...asset.storage_path.split("/"));
    const localFile = path.join(storageRoot, relPath);
    if (!fs.existsSync(localFile)) {
      throw new Error(
        `Missing storage file for media_asset ${asset.id}: ${localFile}`
      );
    }
    const actualHash = sha256File(localFile);
    if (actualHash !== asset.sha256_hex) {
      throw new Error(
        `SHA-256 mismatch for media_asset ${asset.id} (${asset.storage_path}): expected ${asset.sha256_hex}, got ${actualHash}`
      );
    }
    verifiedFiles += 1;
  }

  return {
    ok: true,
    verifiedFiles,
    manifest,
  };
}

/**
 * Remove YYYY-MM-DD backup directories older than retentionDays.
 * Must ONLY be called AFTER the new backup has been verified and promoted.
 */
export function pruneExpiredBackups({
  backupRoot,
  now = new Date(),
  retentionDays = DEFAULT_RETENTION_DAYS,
  preserveDirName = null,
}) {
  if (!fs.existsSync(backupRoot)) return [];
  const cutoffMs = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
  const dateDirRegex = /^\d{4}-\d{2}-\d{2}$/;
  const removed = [];

  for (const entry of fs.readdirSync(backupRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!dateDirRegex.test(entry.name)) continue;
    if (preserveDirName && entry.name === preserveDirName) continue;

    const dirMs = Date.parse(`${entry.name}T00:00:00Z`);
    if (Number.isNaN(dirMs)) continue;
    if (dirMs < cutoffMs) {
      const fullPath = path.join(backupRoot, entry.name);
      fs.rmSync(fullPath, { recursive: true, force: true });
      removed.push(entry.name);
    }
  }

  return removed;
}

/**
 * End-to-end atomic backup pipeline (Condition 3B + 3C):
 * 1. Detect missed runs on startup.
 * 2. Export consistent DB snapshot + media_assets manifest into .tmp/.
 * 3. Download all referenced storage files into .tmp/storage-files/.
 * 4. Verify 100% file count + SHA-256 checksums in .tmp/.
 * 5. Atomically promote .tmp/ -> YYYY-MM-DD (never overwriting good backup on failure).
 * 6. Only AFTER promotion succeeds, prune backups > retentionDays.
 */
export async function runBackupPipeline({
  backupRoot = DEFAULT_BACKUP_ROOT,
  retentionDays = DEFAULT_RETENTION_DAYS,
  now = new Date(),
  fetchSnapshot,
  downloadAsset,
}) {
  fs.mkdirSync(backupRoot, { recursive: true });

  const missedInfo = checkMissedRuns({ backupRoot, now });
  const dateStamp = formatDateStamp(now);
  const tmpDir = path.join(backupRoot, `${formatTimestampStamp(now)}.tmp`);
  const finalDir = path.join(backupRoot, dateStamp);
  const storageRoot = path.join(tmpDir, "storage-files");

  try {
    fs.mkdirSync(storageRoot, { recursive: true });

    const snapshot = await fetchSnapshot();
    if (!snapshot || !snapshot.dumpBuffer) {
      throw new Error("Snapshot missing required pg_dump output (dumpBuffer); JSON partial fallback is disabled.");
    }
    const dumpContent =
      typeof snapshot.dumpBuffer === "string"
        ? Buffer.from(snapshot.dumpBuffer, "utf8")
        : Buffer.isBuffer(snapshot.dumpBuffer)
        ? snapshot.dumpBuffer
        : null;
    if (!dumpContent || dumpContent.length === 0) {
      throw new Error("Snapshot db.dump is empty.");
    }

    const dumpPath = path.join(tmpDir, "db.dump");
    fs.writeFileSync(dumpPath, dumpContent);
    const dumpSha256 = sha256Buffer(dumpContent);

    const mediaAssets = Array.isArray(snapshot.mediaAssets) ? snapshot.mediaAssets : [];
    const manifest = {
      schema_version: 1,
      created_at: now.toISOString(),
      snapshot_isolation: snapshot.isolation || "REPEATABLE READ",
      missed_run_detected: missedInfo.missed,
      rpo_24h_met: missedInfo.rpo24hMet,
      db_dump_file: "db.dump",
      db_dump_sha256: dumpSha256,
      table_counts: snapshot.tableCounts || {},
      total_media_assets: mediaAssets.length,
      media_assets: mediaAssets.map((a) => ({
        id: a.id,
        actor_id: a.actor_id,
        store_id: a.store_id ?? null,
        product_id: a.product_id ?? null,
        order_id: a.order_id ?? null,
        visibility: a.visibility,
        storage_bucket: a.storage_bucket,
        storage_path: a.storage_path,
        mime_type: a.mime_type,
        byte_size: Number(a.byte_size ?? 0),
        sha256_hex: a.sha256_hex,
        status: a.status || "ACTIVE",
      })),
    };

    const manifestPath = path.join(tmpDir, "manifest.json");
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

    for (const asset of manifest.media_assets) {
      const fileBytes = await downloadAsset(asset);
      const destPath = path.join(
        storageRoot,
        asset.storage_bucket,
        ...asset.storage_path.split("/")
      );
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, fileBytes);
    }

    // Condition 3B: verify 100% before promoting .tmp -> YYYY-MM-DD
    const verification = verifyBackupDirectory(tmpDir);

    // Promote atomically without losing existing good backup if rename fails
    let replacedBackup = null;
    if (fs.existsSync(finalDir)) {
      replacedBackup = `${finalDir}.replacing`;
      fs.rmSync(replacedBackup, { recursive: true, force: true });
      fs.renameSync(finalDir, replacedBackup);
    }
    try {
      fs.renameSync(tmpDir, finalDir);
      if (replacedBackup && fs.existsSync(replacedBackup)) {
        fs.rmSync(replacedBackup, { recursive: true, force: true });
      }
    } catch (promoteErr) {
      if (replacedBackup && fs.existsSync(replacedBackup) && !fs.existsSync(finalDir)) {
        fs.renameSync(replacedBackup, finalDir);
      }
      throw promoteErr;
    }

    const statusPayload = {
      status: "SUCCESS",
      last_run_at: now.toISOString(),
      last_successful_backup_at: now.toISOString(),
      last_successful_date: dateStamp,
      last_successful_dir: finalDir,
      missed_run_detected: missedInfo.missed,
      rpo_24h_met: missedInfo.rpo24hMet,
      verified_files: verification.verifiedFiles,
    };
    writeBackupStatus(backupRoot, statusPayload);
    appendStatusLog(
      backupRoot,
      `SUCCESS dir=${finalDir} files=${verification.verifiedFiles} missed=${missedInfo.missed}`
    );

    // Condition 3B: prune >14 days ONLY AFTER new backup succeeded and verified
    const prunedDirs = pruneExpiredBackups({
      backupRoot,
      now,
      retentionDays,
      preserveDirName: dateStamp,
    });

    return {
      ok: true,
      backupDir: finalDir,
      verifiedFiles: verification.verifiedFiles,
      missedInfo,
      prunedDirs,
    };
  } catch (err) {
    // Clean up failed .tmp directory; NEVER touch existing good backups or run pruning
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    const prev = readBackupStatus(backupRoot) || {};
    writeBackupStatus(backupRoot, {
      ...prev,
      status: "FAILED",
      last_run_at: now.toISOString(),
      last_error: err instanceof Error ? err.message : String(err),
      missed_run_detected: missedInfo.missed,
    });
    appendStatusLog(
      backupRoot,
      `FAILED error=${err instanceof Error ? err.message : String(err)}`
    );
    throw err;
  }
}

export function pgConnectionEnvFromUrl(databaseUrl) {
  const parsed = new URL(databaseUrl);
  const host = parsed.hostname;
  const port = parsed.port || "5432";
  const database = parsed.pathname.replace(/^\/+/, "") || "postgres";
  const user = decodeURIComponent(parsed.username || "postgres");
  const password = decodeURIComponent(parsed.password || "");
  const isLocalHost = host === "127.0.0.1" || host === "localhost" || host === "::1";
  const sslMode = parsed.searchParams.get("sslmode") || (isLocalHost ? "disable" : "require");

  return {
    PGHOST: host,
    PGPORT: port,
    PGUSER: user,
    PGDATABASE: database,
    PGPASSWORD: password,
    PGSSLMODE: sslMode,
  };
}

export function resolvePgExecutable(
  binaryName,
  {
    env = process.env,
    platform = process.platform,
    existsSync = fs.existsSync,
    wellKnownDirs = platform === "win32"
      ? [
          "C:\\Program Files\\PostgreSQL\\17\\bin",
          "C:\\Program Files\\PostgreSQL\\17.12\\bin",
        ]
      : [
          "/usr/lib/postgresql/17/bin",
          "/opt/homebrew/opt/postgresql@17/bin",
          "/usr/local/bin",
        ],
  } = {}
) {
  const exeName =
    platform === "win32" && !binaryName.toLowerCase().endsWith(".exe")
      ? `${binaryName}.exe`
      : binaryName;

  const explicitBinDir = (env.PG_BIN_DIR || "").trim();
  if (explicitBinDir) {
    const candidate = path.join(explicitBinDir, exeName);
    if (existsSync(candidate)) return candidate;
  }

  const pathVar = env.PATH || env.Path || "";
  const pathSep = platform === "win32" ? ";" : ":";
  for (const dir of pathVar
    .split(pathSep)
    .map((d) => d.trim())
    .filter(Boolean)) {
    const candidate = path.join(dir, exeName);
    if (existsSync(candidate)) return candidate;
  }

  for (const dir of wellKnownDirs) {
    const candidate = path.join(dir, exeName);
    if (existsSync(candidate)) return candidate;
  }

  return binaryName;
}

export function executePgDump({ snapshotId, databaseUrl, execDump = execFileSync }) {
  if (!snapshotId) {
    throw new Error("pg_dump failed: missing PostgreSQL exported snapshot_id.");
  }
  let dumpBuffer;
  try {
    const pgEnv = pgConnectionEnvFromUrl(databaseUrl);
    const dumpBin = execDump === execFileSync ? resolvePgExecutable("pg_dump") : "pg_dump";
    dumpBuffer = execDump(
      dumpBin,
      ["--format=custom", "--schema=public", `--snapshot=${snapshotId}`],
      {
        maxBuffer: 128 * 1024 * 1024,
        env: {
          ...process.env,
          ...pgEnv,
        },
      }
    );
  } catch (err) {
    throw new Error(
      `pg_dump failed (partial JSON fallback disabled): ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!dumpBuffer || dumpBuffer.length === 0) {
    throw new Error("pg_dump failed: produced empty dump output.");
  }
  return dumpBuffer;
}

async function createPostgresSnapshot(databaseUrl) {
  const { default: pg } = await import("pg");
  const { Pool } = pg;
  const parsedHost = new URL(databaseUrl).hostname;
  const isLocalHost =
    parsedHost === "127.0.0.1" || parsedHost === "localhost" || parsedHost === "::1";

  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: isLocalHost ? false : { rejectUnauthorized: false },
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const snapRes = await client.query("SELECT pg_export_snapshot() AS snapshot_id");
    const snapshotId = snapRes.rows[0]?.snapshot_id;

    const tableCounts = {};
    for (const table of CORE_SNAPSHOT_TABLES) {
      const res = await client.query(`SELECT COUNT(*)::int AS cnt FROM ${table}`);
      tableCounts[table] = res.rows[0]?.cnt ?? 0;
    }

    const mediaRes = await client.query(
      "SELECT id, actor_id, store_id, product_id, order_id, visibility, storage_bucket, storage_path, mime_type, byte_size, sha256_hex, status FROM media_assets WHERE status <> 'DELETED'"
    );

    const dumpBuffer = executePgDump({ snapshotId, databaseUrl });

    await client.query("COMMIT");
    return {
      isolation: "REPEATABLE READ",
      dumpBuffer,
      tableCounts,
      mediaAssets: mediaRes.rows,
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const rootDir = process.cwd();
  loadDotEnvLocal(rootDir);

  if (process.env.NODE_ENV === "production" || process.env.HINEX_ENV === "production") {
    console.error("ERROR: backup-hinex-staging.mjs is for staging/test environments only.");
    process.exit(1);
  }

  const databaseUrl = (process.env.DATABASE_URL || "").trim();
  const supabaseUrl = (process.env.SUPABASE_URL || "").trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

  if (!databaseUrl || !supabaseUrl || !serviceRoleKey) {
    console.error(
      "ERROR: DATABASE_URL, SUPABASE_URL, and SUPABASE_SERVICE_ROLE_KEY are required."
    );
    process.exit(1);
  }

  const { createClient } = await import("@supabase/supabase-js");
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const backupRoot = (process.env.HINEX_BACKUP_DIR || "").trim() || DEFAULT_BACKUP_ROOT;

  const result = await runBackupPipeline({
    backupRoot,
    retentionDays: DEFAULT_RETENTION_DAYS,
    fetchSnapshot: () => createPostgresSnapshot(databaseUrl),
    downloadAsset: async (asset) => {
      const { data, error } = await supabase.storage
        .from(asset.storage_bucket)
        .download(asset.storage_path);
      if (error || !data) {
        throw new Error(
          `Failed to download ${asset.storage_bucket}/${asset.storage_path}: ${error?.message || "empty"}`
        );
      }
      return Buffer.from(await data.arrayBuffer());
    },
  });

  console.log(
    `Staging backup complete: ${result.backupDir} (verified_files=${result.verifiedFiles}, missed_run=${result.missedInfo.missed}, pruned=${result.prunedDirs.length})`
  );
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  main().catch((err) => {
    console.error("Backup failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
