import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  CORE_SNAPSHOT_TABLES,
  resolvePgExecutable,
  sha256Buffer,
  verifyBackupDirectory,
} from "./backup-hinex-staging.mjs";

const SYSTEM_SCHEMAS_BLOCKLIST = new Set([
  "auth",
  "storage",
  "extensions",
  "realtime",
  "_realtime",
  "pgsodium",
  "vault",
  "graphql",
  "graphql_public",
  "pgbouncer",
  "pg_catalog",
  "information_schema",
  "supabase_functions",
  "supabase_migrations",
  "net",
  "cron",
]);

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const eqIdx = token.indexOf("=");
    if (eqIdx > 2) {
      args[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
    } else {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        args[key] = next;
        i += 1;
      } else {
        args[key] = "true";
      }
    }
  }
  return args;
}

export function loadEnvFileIfExists(filePath, { override = false } = {}) {
  if (!filePath || !fs.existsSync(filePath)) return false;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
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
    if (override || !(key in process.env)) {
      process.env[key] = val;
    }
  }
  return true;
}

export function extractSupabaseProjectRefFromUrl(supabaseUrl) {
  if (!supabaseUrl || typeof supabaseUrl !== "string") return null;
  const parsed = new URL(supabaseUrl.trim());
  const host = parsed.hostname.toLowerCase();
  const match = host.match(/^([a-z0-9-]+)\.supabase\.co$/);
  return match ? match[1] : null;
}

export function parseDatabaseTargetInfo(databaseUrl) {
  const parsed = new URL(databaseUrl.trim());
  const host = parsed.hostname.toLowerCase();
  const port = parsed.port || "5432";
  const dbName = parsed.pathname.replace(/^\/+/, "") || "postgres";
  const username = decodeURIComponent(parsed.username || "");
  const isPoolerHost = host.endsWith(".pooler.supabase.com") || host === "pooler.supabase.com";
  const isDirectSupabaseHost = /^db\.([a-z0-9-]+)\.supabase\.co$/.test(host);
  const directMatch = host.match(/^db\.([a-z0-9-]+)\.supabase\.co$/);
  const userRefMatch = username.match(/^[^.]+\.([a-z0-9-]+)$/);
  const supabaseRef = directMatch
    ? directMatch[1]
    : isPoolerHost && userRefMatch
      ? userRefMatch[1]
      : null;

  return {
    host,
    port,
    dbName,
    username,
    isPoolerHost,
    isDirectSupabaseHost,
    isSupabaseHost: isPoolerHost || isDirectSupabaseHost || host.endsWith(".supabase.co"),
    supabaseRef,
    endpointKey: `${host}:${port}/${dbName}`,
  };
}

export function normalizeDatabaseTarget(databaseUrl) {
  const info = parseDatabaseTargetInfo(databaseUrl);
  if (info.supabaseRef) {
    return `supabase-ref:${info.supabaseRef}/${info.dbName}`;
  }
  return info.endpointKey;
}

export function redactDatabaseTarget(databaseUrl) {
  try {
    const info = parseDatabaseTargetInfo(databaseUrl);
    const refPart = info.supabaseRef ? `ref=${info.supabaseRef} ` : "";
    return `${refPart}host=${info.host} port=${info.port} db=${info.dbName}`;
  } catch {
    return "invalid-db-url";
  }
}

export function buildPgEnvFromUrl(databaseUrl) {
  const parsed = new URL(databaseUrl.trim());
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

/**
 * Isolate checks:
 * - Refuses missing/invalid target DB URL.
 * - Refuses when target shares identity or Supabase project reference with source (even across shared pooler host).
 * - Cross-verifies Supabase project_ref between DB connection and SUPABASE_URL / TARGET_SUPABASE_URL.
 * - Refuses if Supabase target cannot be verified independently.
 */
export function assertIsolatedRestoreTarget({
  targetDatabaseUrl,
  sourceDatabaseUrl,
  targetStorageDir,
  targetSupabaseUrl,
  targetSupabaseServiceRoleKey,
  sourceSupabaseUrl,
  storageMode,
  backupDir,
  requireSupabaseRefVerification = false,
}) {
  if (!targetDatabaseUrl || !targetDatabaseUrl.trim()) {
    throw new Error("REFUSED: target database URL is required (TARGET_DATABASE_URL).");
  }

  let targetInfo;
  try {
    targetInfo = parseDatabaseTargetInfo(targetDatabaseUrl);
  } catch {
    throw new Error("REFUSED: target database URL is not a valid URL.");
  }

  if (targetInfo.isPoolerHost && !targetInfo.supabaseRef) {
    throw new Error(
      "REFUSED: Supabase pooler URL is missing project reference in username (expected <user>.<project_ref>)."
    );
  }

  let sourceInfo = null;
  if (sourceDatabaseUrl && sourceDatabaseUrl.trim()) {
    try {
      sourceInfo = parseDatabaseTargetInfo(sourceDatabaseUrl);
    } catch {
      throw new Error("REFUSED: source DATABASE_URL is not a valid URL.");
    }
    if (sourceInfo.isPoolerHost && !sourceInfo.supabaseRef) {
      throw new Error(
        "REFUSED: source Supabase pooler URL is missing project reference in username."
      );
    }
  }

  let sourceSupabaseRef = null;
  if (sourceSupabaseUrl && sourceSupabaseUrl.trim()) {
    try {
      sourceSupabaseRef = extractSupabaseProjectRefFromUrl(sourceSupabaseUrl);
    } catch {
      throw new Error("REFUSED: source SUPABASE_URL is not a valid URL.");
    }
  }

  let targetSupabaseRef = null;
  if (targetSupabaseUrl && targetSupabaseUrl.trim()) {
    try {
      targetSupabaseRef = extractSupabaseProjectRefFromUrl(targetSupabaseUrl);
    } catch {
      throw new Error("REFUSED: TARGET_SUPABASE_URL is not a valid URL.");
    }
    if (!targetSupabaseRef) {
      throw new Error("REFUSED: TARGET_SUPABASE_URL must be a valid https://<project_ref>.supabase.co URL.");
    }
  }

  if (
    targetSupabaseUrl &&
    sourceSupabaseUrl &&
    targetSupabaseUrl.trim().replace(/\/+$/, "").toLowerCase() ===
      sourceSupabaseUrl.trim().replace(/\/+$/, "").toLowerCase()
  ) {
    throw new Error(
      "REFUSED: TARGET_SUPABASE_URL matches source SUPABASE_URL. Overwriting source Storage is forbidden."
    );
  }

  if (sourceInfo && sourceSupabaseRef && sourceInfo.supabaseRef && sourceInfo.supabaseRef !== sourceSupabaseRef) {
    throw new Error(
      `REFUSED: source DATABASE_URL project reference (${sourceInfo.supabaseRef}) does not match source SUPABASE_URL (${sourceSupabaseRef}).`
    );
  }

  if (targetSupabaseRef && !targetInfo.supabaseRef) {
    throw new Error(
      `REFUSED: TARGET_SUPABASE_URL (${targetSupabaseRef}) requires target database URL to carry a matching Supabase project reference (direct db.<ref>.supabase.co or pooler user.<ref>).`
    );
  }

  if (targetSupabaseRef && targetInfo.supabaseRef && targetInfo.supabaseRef !== targetSupabaseRef) {
    throw new Error(
      `REFUSED: target database project reference (${targetInfo.supabaseRef}) does not match TARGET_SUPABASE_URL (${targetSupabaseRef}).`
    );
  }

  const effectiveSourceRef = sourceInfo?.supabaseRef || sourceSupabaseRef;
  const effectiveTargetRef = targetInfo.supabaseRef || targetSupabaseRef;

  if (effectiveSourceRef && effectiveTargetRef && effectiveSourceRef === effectiveTargetRef) {
    throw new Error(
      `REFUSED: target database project reference (${effectiveTargetRef}) matches source project reference.`
    );
  }

  // When no Supabase project_ref is available (e.g. generic host), endpointKey must differ.
  // Note: when both have distinct Supabase project_ref values on a shared pooler host, endpointKey matches by region but refs differ.
  if (sourceInfo && !effectiveSourceRef && !effectiveTargetRef && sourceInfo.endpointKey === targetInfo.endpointKey) {
    throw new Error(
      `REFUSED: target database (${targetInfo.endpointKey}) matches source/current DATABASE_URL. Overwriting source DB is forbidden.`
    );
  }

  if (
    sourceInfo &&
    effectiveSourceRef &&
    effectiveTargetRef &&
    targetInfo.endpointKey === sourceInfo.endpointKey &&
    !targetInfo.isPoolerHost
  ) {
    throw new Error(
      `REFUSED: target database (${targetInfo.endpointKey}) matches source/current DATABASE_URL. Overwriting source DB is forbidden.`
    );
  }

  const isSupabaseTarget = Boolean(targetInfo.isSupabaseHost || targetSupabaseUrl || requireSupabaseRefVerification);
  if (isSupabaseTarget) {
    if (!effectiveTargetRef) {
      throw new Error(
        "REFUSED: cannot verify target Supabase project reference from target DB URL or TARGET_SUPABASE_URL."
      );
    }
    if ((sourceDatabaseUrl || sourceSupabaseUrl) && !effectiveSourceRef) {
      throw new Error(
        "REFUSED: cannot verify source Supabase project reference to guarantee target isolation."
      );
    }
  }

  const resolvedMode =
    storageMode ||
    (targetSupabaseUrl && targetStorageDir
      ? null
      : targetSupabaseUrl
        ? "supabase"
        : targetStorageDir
          ? "local"
          : null);

  if (targetSupabaseUrl && targetStorageDir && !storageMode) {
    throw new Error(
      "REFUSED: both TARGET_SUPABASE_URL and target storage dir are set; specify --storage-mode=supabase or --storage-mode=local."
    );
  }

  if (resolvedMode === "supabase") {
    if (!targetSupabaseUrl || !targetSupabaseRef) {
      throw new Error("REFUSED: TARGET_SUPABASE_URL is required for Supabase Storage restore mode.");
    }
    if (!targetSupabaseServiceRoleKey || !String(targetSupabaseServiceRoleKey).trim()) {
      throw new Error(
        "REFUSED: TARGET_SUPABASE_SERVICE_ROLE_KEY is required for Supabase Storage restore mode."
      );
    }
  } else if (resolvedMode === "local") {
    if (!targetStorageDir) {
      throw new Error("REFUSED: --target-storage-dir (or TARGET_STORAGE_DIR) is required for local storage mode.");
    }
    if (
      backupDir &&
      path.resolve(targetStorageDir) === path.resolve(path.join(backupDir, "storage-files"))
    ) {
      throw new Error("REFUSED: --target-storage-dir cannot be the backup source directory itself.");
    }
  } else {
    throw new Error(
      "REFUSED: specify Supabase target (TARGET_SUPABASE_URL + TARGET_SUPABASE_SERVICE_ROLE_KEY) or --target-storage-dir for isolated file restore."
    );
  }

  return {
    storageMode: resolvedMode,
    sourceRef: effectiveSourceRef || null,
    targetRef: effectiveTargetRef || null,
    targetInfo,
  };
}

/**
 * Runtime isolation check against live source and target PostgreSQL connections:
 * - Refuses if both return the same system_identifier (same cluster/instance).
 * - Confirms live session current_user project reference matches expected targetRef when Supabase pooler is used.
 */
export async function verifyLivePostgresIsolation({
  sourceDatabaseUrl,
  targetDatabaseUrl,
  expectedSourceRef,
  expectedTargetRef,
  queryServerIdentity,
}) {
  if (!sourceDatabaseUrl || !sourceDatabaseUrl.trim()) {
    throw new Error("REFUSED: source DATABASE_URL is required for live isolation verification.");
  }

  const readIdentity =
    queryServerIdentity ||
    (async (url) => {
      const { default: pg } = await import("pg");
      const { Pool } = pg;
      const parsed = new URL(url.trim());
      const isLocal =
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "localhost" ||
        parsed.hostname === "::1";
      const pool = new Pool({
        connectionString: url,
        ssl: isLocal ? false : { rejectUnauthorized: false },
        connectionTimeoutMillis: 10000,
      });
      try {
        const baseRes = await pool.query(
          "SELECT current_database() AS db, current_user AS usr, inet_server_addr()::text AS addr, inet_server_port()::int AS port"
        );
        let systemIdentifier = null;
        try {
          const sysRes = await pool.query("SELECT system_identifier::text AS sys_id FROM pg_control_system()");
          systemIdentifier = sysRes.rows[0]?.sys_id || null;
        } catch {
          systemIdentifier = null;
        }
        return {
          db: baseRes.rows[0]?.db || null,
          usr: baseRes.rows[0]?.usr || null,
          addr: baseRes.rows[0]?.addr || null,
          port: baseRes.rows[0]?.port || null,
          systemIdentifier,
        };
      } finally {
        await pool.end();
      }
    });

  const [srcId, tgtId] = await Promise.all([
    readIdentity(sourceDatabaseUrl),
    readIdentity(targetDatabaseUrl),
  ]);

  if (srcId.systemIdentifier && tgtId.systemIdentifier && srcId.systemIdentifier === tgtId.systemIdentifier) {
    throw new Error(
      `REFUSED: source and target database share identical PostgreSQL system_identifier (${tgtId.systemIdentifier}).`
    );
  }

  if (expectedTargetRef) {
    const liveUsr = String(tgtId.usr || "");
    const liveUsrRef = liveUsr.includes(".") ? liveUsr.split(".").slice(1).join(".") : null;
    if (liveUsrRef && liveUsrRef !== expectedTargetRef) {
      throw new Error(
        `REFUSED: live target session user (${liveUsr}) does not match expected target project reference (${expectedTargetRef}).`
      );
    }
    if (expectedSourceRef && liveUsrRef && liveUsrRef === expectedSourceRef) {
      throw new Error(
        `REFUSED: live target session user belongs to source project reference (${expectedSourceRef}).`
      );
    }
  }

  return { srcId, tgtId };
}

/**
 * Filter pg_restore TOC lines (`pg_restore -l`) to ONLY application objects in `public` schema.
 * Drops `SCHEMA - public`, all `EXTENSION` items, and any Supabase system schema objects
 * (`auth`, `storage`, `extensions`, `pgsodium`, `vault`, `realtime`, etc.) so `--clean`
 * never attempts to drop or overwrite Supabase platform components.
 */
export function filterPgRestoreTocLines(tocText) {
  const lines = String(tocText || "").split(/\r?\n/);
  const kept = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(";")) {
      kept.push(line);
      continue;
    }

    // Format: "<dumpId>; <tableOid> <objOid> <TYPE> <schema_or_-> <name> <owner>"
    const semiIdx = line.indexOf(";");
    if (semiIdx < 0) continue;
    const afterSemi = line.slice(semiIdx + 1).trim();
    const parts = afterSemi.split(/\s+/);
    // parts[0]=tableOid, parts[1]=objOid, parts[2]=TYPE, parts[3]=schema, parts[4]=name
    const objType = (parts[2] || "").toUpperCase();
    const nextToken = (parts[3] || "").toUpperCase();
    const schema = (parts[3] || "").toLowerCase();
    const objName = (parts[4] || "").toLowerCase();

    if (
      objType === "EXTENSION" ||
      objType === "EVENT" ||
      objType === "PUBLICATION" ||
      objType === "SUBSCRIPTION" ||
      objType === "SERVER" ||
      objType === "USER" ||
      (objType === "DEFAULT" && nextToken === "ACL") ||
      objType === "ACL" ||
      objType === "COMMENT"
    ) {
      continue;
    }

    if (objType === "SCHEMA") {
      // Never DROP/CREATE schema public or Supabase system schemas via --clean
      continue;
    }

    if (SYSTEM_SCHEMAS_BLOCKLIST.has(schema)) {
      continue;
    }

    // Multi-word TOC types in pg_restore -l shift the schema column index:
    // "TABLE DATA <schema>", "FOREIGN TABLE <schema>", "FK CONSTRAINT <schema>",
    // "ROW SECURITY <schema>", "SEQUENCE SET <schema>", "MATERIALIZED VIEW <schema>",
    // "SEQUENCE OWNED BY <schema>", "MATERIALIZED VIEW DATA <schema>"
    let resolvedSchema = schema;
    let nameIdx = 4;
    if (
      (objType === "TABLE" && nextToken === "DATA") ||
      (objType === "FOREIGN" && nextToken === "TABLE") ||
      (objType === "FK" && nextToken === "CONSTRAINT") ||
      (objType === "ROW" && nextToken === "SECURITY") ||
      (objType === "SEQUENCE" && nextToken === "SET") ||
      (objType === "MATERIALIZED" &&
        nextToken === "VIEW" &&
        (parts[4] || "").toUpperCase() !== "DATA")
    ) {
      resolvedSchema = (parts[4] || "").toLowerCase();
      nameIdx = 5;
    } else if (
      (objType === "SEQUENCE" &&
        nextToken === "OWNED" &&
        (parts[4] || "").toUpperCase() === "BY") ||
      (objType === "MATERIALIZED" &&
        nextToken === "VIEW" &&
        (parts[4] || "").toUpperCase() === "DATA")
    ) {
      resolvedSchema = (parts[5] || "").toLowerCase();
      nameIdx = 6;
    }

    const resolvedName = (parts[nameIdx] || objName).toLowerCase();
    if (SYSTEM_SCHEMAS_BLOCKLIST.has(resolvedSchema)) {
      continue;
    }

    if (resolvedSchema !== "public") {
      continue;
    }

    if (resolvedName.startsWith("_realtime") || resolvedName.startsWith("pg_stat_")) {
      continue;
    }

    kept.push(line);
  }

  return kept.join("\n") + "\n";
}

/**
 * Post-restore verification:
 * 1. Core table counts in restored DB match manifest.table_counts (including buyer_carts).
 * 2. 100% of media_assets rows in restored DB exist in target storage and match sha256_hex.
 */
export async function verifyRestoredLinksAndCounts({
  manifest,
  readRestoredTableCounts,
  readRestoredMediaAssets,
  readTargetStorageBytes,
}) {
  const actualCounts = await readRestoredTableCounts();
  const expectedCounts = manifest.table_counts || {};
  for (const [table, expected] of Object.entries(expectedCounts)) {
    const actual = Number(actualCounts[table] ?? 0);
    if (actual !== Number(expected)) {
      throw new Error(
        `Post-restore count mismatch on table ${table}: expected ${expected}, got ${actual}`
      );
    }
  }

  const restoredAssets = await readRestoredMediaAssets();
  if (restoredAssets.length !== manifest.media_assets.length) {
    throw new Error(
      `Post-restore media_assets count mismatch: expected ${manifest.media_assets.length}, got ${restoredAssets.length}`
    );
  }

  let verifiedLinks = 0;
  for (const asset of restoredAssets) {
    const bytes = await readTargetStorageBytes(asset);
    if (!bytes) {
      throw new Error(
        `Post-restore broken DB<->storage link for media_asset ${asset.id}: ${asset.storage_bucket}/${asset.storage_path}`
      );
    }
    const actualHash = sha256Buffer(bytes);
    if (actualHash !== asset.sha256_hex) {
      throw new Error(
        `Post-restore SHA-256 mismatch for media_asset ${asset.id}: expected ${asset.sha256_hex}, got ${actualHash}`
      );
    }
    verifiedLinks += 1;
  }

  return {
    ok: true,
    verifiedTables: Object.keys(expectedCounts).length,
    verifiedLinks,
  };
}

export async function createSupabaseStorageTarget({
  supabaseUrl,
  serviceRoleKey,
  privateBucket = "hinex-private",
  publicBucket = "hinex-public",
  supabaseClient = null,
}) {
  let client = supabaseClient;
  if (!client) {
    const { createClient } = await import("@supabase/supabase-js");
    client = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  const { data: buckets, error: listErr } = await client.storage.listBuckets();
  if (listErr) {
    throw new Error(`Target Supabase Storage listBuckets failed: ${listErr.message}`);
  }
  const existing = new Set((buckets || []).map((b) => b.name));

  for (const spec of [
    { name: privateBucket, isPublic: false },
    { name: publicBucket, isPublic: true },
  ]) {
    if (!existing.has(spec.name)) {
      const { error: createErr } = await client.storage.createBucket(spec.name, {
        public: spec.isPublic,
        fileSizeLimit: 10 * 1024 * 1024,
      });
      if (createErr) {
        throw new Error(`Failed creating target bucket ${spec.name}: ${createErr.message}`);
      }
    }
  }

  return {
    uploadAsset: async (asset, bytes) => {
      const { error } = await client.storage
        .from(asset.storage_bucket)
        .upload(asset.storage_path, bytes, {
          upsert: true,
          contentType: asset.mime_type || "application/octet-stream",
        });
      if (error) {
        throw new Error(
          `Target Storage upload failed (${asset.storage_bucket}/${asset.storage_path}): ${error.message}`
        );
      }
    },
    readTargetStorageBytes: async (asset) => {
      const { data, error } = await client.storage
        .from(asset.storage_bucket)
        .download(asset.storage_path);
      if (error || !data) {
        return null;
      }
      return Buffer.from(await data.arrayBuffer());
    },
  };
}

export async function runRestorePipeline({
  backupDir,
  targetDatabaseUrl,
  sourceDatabaseUrl,
  targetStorageDir,
  targetSupabaseUrl,
  targetSupabaseServiceRoleKey,
  sourceSupabaseUrl,
  storageMode,
  requireSupabaseRefVerification = false,
  verifyLiveIsolation,
  restoreDatabase,
  uploadAsset,
  readRestoredTableCounts,
  readRestoredMediaAssets,
  readTargetStorageBytes,
}) {
  const isolation = assertIsolatedRestoreTarget({
    targetDatabaseUrl,
    sourceDatabaseUrl,
    targetStorageDir,
    targetSupabaseUrl,
    targetSupabaseServiceRoleKey,
    sourceSupabaseUrl,
    storageMode,
    backupDir,
    requireSupabaseRefVerification,
  });

  if (verifyLiveIsolation) {
    await verifyLiveIsolation(isolation);
  }

  // Verify backup integrity before modifying target
  const { manifest, verifiedFiles } = verifyBackupDirectory(backupDir);
  const dumpPath = path.join(backupDir, manifest.db_dump_file || "db.dump");
  const storageRoot = path.join(backupDir, "storage-files");

  await restoreDatabase(dumpPath, manifest);

  for (const asset of manifest.media_assets) {
    const localFile = path.join(
      storageRoot,
      asset.storage_bucket,
      ...asset.storage_path.split("/")
    );
    const bytes = fs.readFileSync(localFile);
    await uploadAsset(asset, bytes);
  }

  const verification = await verifyRestoredLinksAndCounts({
    manifest,
    readRestoredTableCounts,
    readRestoredMediaAssets,
    readTargetStorageBytes,
  });

  return {
    ok: true,
    storageMode: isolation.storageMode,
    sourceRef: isolation.sourceRef,
    targetRef: isolation.targetRef,
    verifiedBackupFiles: verifiedFiles,
    ...verification,
  };
}

export async function restorePostgresDump(
  targetDatabaseUrl,
  dumpPath,
  { execRestore = execFileSync } = {}
) {
  const pgEnv = buildPgEnvFromUrl(targetDatabaseUrl);
  const childEnv = { ...process.env, ...pgEnv };
  const restoreBin = execRestore === execFileSync ? resolvePgExecutable("pg_restore") : "pg_restore";

  const tocRaw = execRestore(restoreBin, ["--list", dumpPath], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: childEnv,
  });
  const filteredToc = filterPgRestoreTocLines(String(tocRaw || ""));
  const tocPath = path.join(
    os.tmpdir(),
    `hinex-pg-restore-toc-${process.pid}-${Date.now()}.list`
  );
  fs.writeFileSync(tocPath, filteredToc, "utf8");

  try {
    execRestore(
      restoreBin,
      [
        "--schema=public",
        "--clean",
        "--if-exists",
        "--no-owner",
        "--no-privileges",
        "--use-list",
        tocPath,
        "--dbname",
        pgEnv.PGDATABASE,
        dumpPath,
      ],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: childEnv }
    );
  } finally {
    if (fs.existsSync(tocPath)) {
      fs.rmSync(tocPath, { force: true });
    }
  }
}

async function main() {
  const rootDir = process.cwd();
  loadEnvFileIfExists(path.join(rootDir, ".env.local"), { override: false });
  loadEnvFileIfExists(path.join(rootDir, ".env.restore.local"), { override: true });

  const args = parseCliArgs(process.argv.slice(2));
  for (const forbiddenSecretFlag of [
    "target-database-url",
    "source-database-url",
    "target-supabase-service-role-key",
    "service-role-key",
    "password",
  ]) {
    if (forbiddenSecretFlag in args) {
      throw new Error(
        `REFUSED: Do not pass '${forbiddenSecretFlag}' on CLI arguments; configure it safely in .env.restore.local or environment variables.`
      );
    }
  }

  const backupDir = args["backup-dir"];
  if (!backupDir) {
    throw new Error("ERROR: --backup-dir is required.");
  }

  const targetDatabaseUrl = (process.env.TARGET_DATABASE_URL || "").trim();
  const sourceDatabaseUrl = (process.env.DATABASE_URL || "").trim();
  const targetSupabaseUrl = (process.env.TARGET_SUPABASE_URL || "").trim();
  const targetSupabaseServiceRoleKey = (process.env.TARGET_SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const sourceSupabaseUrl = (process.env.SUPABASE_URL || "").trim();
  const targetStorageDir = args["target-storage-dir"] || (process.env.TARGET_STORAGE_DIR || "").trim() || undefined;
  const storageModeArg = args["storage-mode"] || (process.env.TARGET_STORAGE_MODE || "").trim() || undefined;

  if (!sourceDatabaseUrl) {
    throw new Error("REFUSED: source DATABASE_URL is missing from .env.local/environment (cannot verify isolation).");
  }

  const privateBucket =
    (process.env.SUPABASE_STORAGE_PRIVATE_BUCKET || "").trim() || "hinex-private";
  const publicBucket =
    (process.env.SUPABASE_STORAGE_PUBLIC_BUCKET || "").trim() || "hinex-public";

  const previewIsolation = assertIsolatedRestoreTarget({
    targetDatabaseUrl,
    sourceDatabaseUrl,
    targetStorageDir,
    targetSupabaseUrl,
    targetSupabaseServiceRoleKey,
    sourceSupabaseUrl,
    storageMode: storageModeArg,
    backupDir,
    requireSupabaseRefVerification: true,
  });

  console.log(
    `Restore precheck OK: source=[${redactDatabaseTarget(sourceDatabaseUrl)}] target=[${redactDatabaseTarget(targetDatabaseUrl)}] storageMode=${previewIsolation.storageMode}`
  );

  const { default: pg } = await import("pg");
  const { Pool } = pg;

  const storageHandler =
    previewIsolation.storageMode === "supabase"
      ? await createSupabaseStorageTarget({
          supabaseUrl: targetSupabaseUrl,
          serviceRoleKey: targetSupabaseServiceRoleKey,
          privateBucket,
          publicBucket,
        })
      : {
          uploadAsset: async (asset, bytes) => {
            const dest = path.join(
              targetStorageDir,
              asset.storage_bucket,
              ...asset.storage_path.split("/")
            );
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, bytes);
          },
          readTargetStorageBytes: async (asset) => {
            const file = path.join(
              targetStorageDir,
              asset.storage_bucket,
              ...asset.storage_path.split("/")
            );
            return fs.existsSync(file) ? fs.readFileSync(file) : null;
          },
        };

  const result = await runRestorePipeline({
    backupDir,
    targetDatabaseUrl,
    sourceDatabaseUrl,
    targetStorageDir,
    targetSupabaseUrl,
    targetSupabaseServiceRoleKey,
    sourceSupabaseUrl,
    storageMode: previewIsolation.storageMode,
    requireSupabaseRefVerification: true,
    verifyLiveIsolation: (iso) =>
      verifyLivePostgresIsolation({
        sourceDatabaseUrl,
        targetDatabaseUrl,
        expectedSourceRef: iso.sourceRef,
        expectedTargetRef: iso.targetRef,
      }),
    restoreDatabase: (dumpPath) => restorePostgresDump(targetDatabaseUrl, dumpPath),
    uploadAsset: storageHandler.uploadAsset,
    readRestoredTableCounts: async () => {
      const host = new URL(targetDatabaseUrl).hostname;
      const isLocal = host === "127.0.0.1" || host === "localhost" || host === "::1";
      const pool = new Pool({
        connectionString: targetDatabaseUrl,
        ssl: isLocal ? false : { rejectUnauthorized: false },
      });
      try {
        const counts = {};
        for (const table of CORE_SNAPSHOT_TABLES) {
          const res = await pool.query(`SELECT COUNT(*)::int AS cnt FROM ${table}`);
          counts[table] = res.rows[0]?.cnt ?? 0;
        }
        return counts;
      } finally {
        await pool.end();
      }
    },
    readRestoredMediaAssets: async () => {
      const host = new URL(targetDatabaseUrl).hostname;
      const isLocal = host === "127.0.0.1" || host === "localhost" || host === "::1";
      const pool = new Pool({
        connectionString: targetDatabaseUrl,
        ssl: isLocal ? false : { rejectUnauthorized: false },
      });
      try {
        const res = await pool.query(
          "SELECT id, storage_bucket, storage_path, sha256_hex FROM media_assets WHERE status <> 'DELETED'"
        );
        return res.rows;
      } finally {
        await pool.end();
      }
    },
    readTargetStorageBytes: storageHandler.readTargetStorageBytes,
  });

  console.log(
    `Restore verified successfully: mode=${result.storageMode}, tables=${result.verifiedTables}, links=${result.verifiedLinks}`
  );
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  main().catch((err) => {
    console.error("Restore failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
