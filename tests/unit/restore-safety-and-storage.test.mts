import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CORE_SNAPSHOT_TABLES,
  executePgDump,
  pgConnectionEnvFromUrl,
  resolvePgExecutable,
} from "../../scripts/backup-hinex-staging.mjs";
import {
  assertIsolatedRestoreTarget,
  buildPgEnvFromUrl,
  createSupabaseStorageTarget,
  extractSupabaseProjectRefFromUrl,
  filterPgRestoreTocLines,
  normalizeDatabaseTarget,
  parseDatabaseTargetInfo,
  redactDatabaseTarget,
  restorePostgresDump,
  runRestorePipeline,
  verifyLivePostgresIsolation,
} from "../../scripts/restore-hinex-staging.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

const FAKE_SRC_REF = "srcref999";
const FAKE_TGT_REF = "tgtref888";
const FAKE_SRC_PW = "fake-source-secret-999";
const FAKE_TGT_PW = "fake-target-secret-888";
const FAKE_SRC_DB = `postgresql://postgres.${FAKE_SRC_REF}:${FAKE_SRC_PW}@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`;
const FAKE_TGT_DB = `postgresql://postgres.${FAKE_TGT_REF}:${FAKE_TGT_PW}@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`;
const FAKE_SRC_URL = `https://${FAKE_SRC_REF}.supabase.co`;
const FAKE_TGT_URL = `https://${FAKE_TGT_REF}.supabase.co`;
const FAKE_TGT_SRK = "fake-target-service-role-key-not-real";

function sha256Hex(buf: Buffer | string): string {
  return createHash("sha256").update(buf).digest("hex");
}

function createFakeSupabaseClient(options: { tamperDownload?: boolean } = {}) {
  const buckets = new Map<string, { public: boolean; fileSizeLimit?: number }>();
  const objects = new Map<string, Map<string, Buffer>>();
  const calls: string[] = [];

  return {
    calls,
    buckets,
    objects,
    storage: {
      async listBuckets() {
        calls.push("listBuckets");
        return {
          data: [...buckets.entries()].map(([name, cfg]) => ({
            id: name,
            name,
            public: cfg.public,
          })),
          error: null,
        };
      },
      async createBucket(name: string, cfg: { public: boolean; fileSizeLimit?: number }) {
        calls.push(`createBucket:${name}:public=${cfg.public}`);
        buckets.set(name, cfg);
        if (!objects.has(name)) {
          objects.set(name, new Map());
        }
        return { data: { name }, error: null };
      },
      from(bucketName: string) {
        return {
          async upload(objectPath: string, body: Buffer, opts: { upsert?: boolean; contentType?: string }) {
            calls.push(`upload:${bucketName}:${objectPath}:upsert=${Boolean(opts?.upsert)}`);
            if (!objects.has(bucketName)) {
              objects.set(bucketName, new Map());
            }
            objects.get(bucketName)!.set(objectPath, Buffer.from(body));
            return { data: { path: objectPath }, error: null };
          },
          async download(objectPath: string) {
            calls.push(`download:${bucketName}:${objectPath}`);
            const raw = objects.get(bucketName)?.get(objectPath);
            if (!raw) {
              return { data: null, error: { message: `Not found: ${bucketName}/${objectPath}` } };
            }
            const out = options.tamperDownload
              ? Buffer.concat([raw, Buffer.from("-tampered")])
              : Buffer.from(raw);
            return {
              data: new Blob([out]),
              error: null,
            };
          },
        };
      },
    },
  };
}

describe("backup/restore secret hygiene & env-only PG credentials", () => {
  it("executePgDump passes PG* via child env and never puts credentials in pg_dump argv", () => {
    const pgEnv = pgConnectionEnvFromUrl(FAKE_SRC_DB);
    assert.equal(pgEnv.PGHOST, "aws-0-ap-southeast-1.pooler.supabase.com");
    assert.equal(pgEnv.PGPORT, "5432");
    assert.equal(pgEnv.PGUSER, `postgres.${FAKE_SRC_REF}`);
    assert.equal(pgEnv.PGDATABASE, "postgres");
    assert.equal(pgEnv.PGPASSWORD, FAKE_SRC_PW);
    assert.equal(pgEnv.PGSSLMODE, "require");

    let capturedCmd = "";
    let capturedArgs: string[] = [];
    let capturedOpts: { env?: Record<string, string | undefined> } = {};
    const fakeDump = Buffer.from("PGDMP-fake");

    const out = executePgDump({
      snapshotId: "00000000-00000001-1",
      databaseUrl: FAKE_SRC_DB,
      execDump: ((cmd: string, args: string[], opts: { env?: Record<string, string | undefined> }) => {
        capturedCmd = cmd;
        capturedArgs = args;
        capturedOpts = opts;
        return fakeDump;
      }) as never,
    });

    assert.equal(out.toString(), "PGDMP-fake");
    assert.equal(capturedCmd, "pg_dump");
    assert.ok(capturedArgs.includes("--format=custom"));
    assert.ok(capturedArgs.includes("--schema=public"));
    assert.ok(capturedArgs.includes("--snapshot=00000000-00000001-1"));
    for (const arg of capturedArgs) {
      assert.ok(!arg.includes(FAKE_SRC_PW), "password leaked into pg_dump argv");
      assert.ok(!arg.includes("postgresql://"), "connection string leaked into pg_dump argv");
    }
    assert.equal(capturedOpts.env?.PGPASSWORD, FAKE_SRC_PW);
    assert.equal(capturedOpts.env?.PGUSER, `postgres.${FAKE_SRC_REF}`);
  });

  it("restorePostgresDump passes PG* via child env, filters TOC to public schema, and never passes URL/password in argv", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hinex-restore-cmd-"));
    try {
      const dumpPath = path.join(tmpDir, "hinex.dump");
      fs.writeFileSync(dumpPath, Buffer.from("PGDMP-fake"));

      const invocations: Array<{ cmd: string; args: string[]; env?: Record<string, string | undefined> }> = [];
      let capturedUseListContent = "";

      const sampleToc = [
        "; Archive created at fake time",
        "1; 2615 2200 SCHEMA - public postgres",
        "2; 2615 16400 SCHEMA - auth supabase_admin",
        "3; 3079 16401 EXTENSION - pgcrypto ",
        "10; 1259 16500 TABLE auth users supabase_admin",
        "11; 1259 16501 TABLE storage objects supabase_storage_admin",
        "12; 1259 16502 TABLE public buyer_carts postgres",
        "13; 1259 16503 TABLE public orders postgres",
        "14; 1259 16504 SEQUENCE public orders_id_seq postgres",
        "15; 0 0 SEQUENCE SET public orders_id_seq postgres",
        "16; 2606 16505 FK CONSTRAINT public buyer_carts_user_fkey postgres",
        "17; 0 0 ACL - TABLE public orders postgres",
      ].join("\n");

      await restorePostgresDump(FAKE_TGT_DB, dumpPath, {
        execRestore: ((cmd: string, args: string[], opts: { env?: Record<string, string | undefined> }) => {
          invocations.push({ cmd, args, env: opts?.env });
          if (args.includes("--list")) {
            return sampleToc;
          }
          const listFlagIdx = args.findIndex((a) => a === "--use-list");
          assert.ok(listFlagIdx >= 0, "expected --use-list flag");
          const listPath = args[listFlagIdx + 1];
          capturedUseListContent = fs.readFileSync(listPath, "utf8");
          return "";
        }) as never,
      });

      assert.equal(invocations.length, 2);
      for (const call of invocations) {
        assert.equal(call.cmd, "pg_restore");
        for (const arg of call.args) {
          assert.ok(!arg.includes(FAKE_TGT_PW), "password leaked into pg_restore argv");
          assert.ok(!arg.includes("postgresql://"), "URL leaked into pg_restore argv");
        }
        assert.equal(call.env?.PGPASSWORD, FAKE_TGT_PW);
        assert.equal(call.env?.PGUSER, `postgres.${FAKE_TGT_REF}`);
      }

      const restoreCall = invocations[1];
      assert.ok(restoreCall.args.includes("--schema=public"));
      assert.ok(restoreCall.args.includes("--clean"));
      assert.ok(restoreCall.args.includes("--if-exists"));
      assert.ok(restoreCall.args.includes("--no-owner"));
      assert.ok(restoreCall.args.includes("--no-privileges"));
      assert.ok(restoreCall.args.includes("--dbname"));
      assert.ok(restoreCall.args.includes("postgres"));

      assert.match(capturedUseListContent, /TABLE public buyer_carts/);
      assert.match(capturedUseListContent, /TABLE public orders/);
      assert.match(capturedUseListContent, /SEQUENCE SET public orders_id_seq/);
      assert.match(capturedUseListContent, /FK CONSTRAINT public buyer_carts_user_fkey/);
      assert.doesNotMatch(capturedUseListContent, /SCHEMA - public/);
      assert.doesNotMatch(capturedUseListContent, /EXTENSION/);
      assert.doesNotMatch(capturedUseListContent, /TABLE auth users/);
      assert.doesNotMatch(capturedUseListContent, /TABLE storage objects/);
      assert.doesNotMatch(capturedUseListContent, /\bACL\b/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("redactDatabaseTarget strips password and username while preserving ref/host/port/db", () => {
    const redacted = redactDatabaseTarget(FAKE_SRC_DB);
    assert.ok(!redacted.includes(FAKE_SRC_PW));
    assert.ok(!redacted.includes(`postgres.${FAKE_SRC_REF}`));
    assert.ok(!redacted.includes("postgresql://"));
    assert.match(redacted, new RegExp(`ref=${FAKE_SRC_REF}`));
    assert.match(redacted, /host=aws-0-ap-southeast-1\.pooler\.supabase\.com/);
    assert.match(redacted, /port=5432/);
    assert.match(redacted, /db=postgres/);
  });

  it("CLI main refuses secret flags passed on command line before doing any work", () => {
    const scriptPath = path.join(REPO_ROOT, "scripts", "restore-hinex-staging.mjs");
    let stderrAndStdout = "";
    let exitCode = 0;

    try {
      execFileSync(
        process.execPath,
        [
          scriptPath,
          "--backup-dir=./tmp-nonexistent",
          `--target-database-url=${FAKE_TGT_DB}`,
        ],
        { cwd: REPO_ROOT, encoding: "utf8", stdio: "pipe" }
      );
    } catch (err: unknown) {
      const e = err as { status?: number; stderr?: string; stdout?: string };
      exitCode = e.status ?? 1;
      stderrAndStdout = `${e.stdout ?? ""}\n${e.stderr ?? ""}`;
    }

    assert.notEqual(exitCode, 0);
    assert.match(stderrAndStdout, /REFUSED/);
    assert.ok(!stderrAndStdout.includes(FAKE_TGT_PW), "CLI error must never echo password");
  });
});

describe("Supabase project ref & live cluster isolation checks (incl. shared pooler host)", () => {
  it("parses pooler usernames and Supabase URL project refs", () => {
    assert.equal(extractSupabaseProjectRefFromUrl(FAKE_SRC_URL), FAKE_SRC_REF);
    const info = parseDatabaseTargetInfo(FAKE_SRC_DB);
    assert.equal(info.isPoolerHost, true);
    assert.equal(info.supabaseRef, FAKE_SRC_REF);
    assert.equal(normalizeDatabaseTarget(FAKE_SRC_DB), `supabase-ref:${FAKE_SRC_REF}/postgres`);
    const env = buildPgEnvFromUrl(FAKE_TGT_DB);
    assert.equal(env.PGUSER, `postgres.${FAKE_TGT_REF}`);
  });

  it("refuses same pooler host when source and target share the same project_ref", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hinex-iso-same-"));
    try {
      assert.throws(
        () =>
          assertIsolatedRestoreTarget({
            targetDatabaseUrl: FAKE_SRC_DB,
            sourceDatabaseUrl: FAKE_SRC_DB,
            targetSupabaseUrl: FAKE_SRC_URL,
            targetSupabaseServiceRoleKey: FAKE_TGT_SRK,
            sourceSupabaseUrl: FAKE_SRC_URL,
            backupDir: path.join(tmpDir, "backup"),
            requireSupabaseRefVerification: true,
          }),
        /REFUSED/
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("allows shared pooler host ONLY when project_ref differs and matches Supabase URLs", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hinex-iso-diff-"));
    try {
      const res = assertIsolatedRestoreTarget({
        targetDatabaseUrl: FAKE_TGT_DB,
        sourceDatabaseUrl: FAKE_SRC_DB,
        targetSupabaseUrl: FAKE_TGT_URL,
        targetSupabaseServiceRoleKey: FAKE_TGT_SRK,
        sourceSupabaseUrl: FAKE_SRC_URL,
        backupDir: path.join(tmpDir, "backup"),
        requireSupabaseRefVerification: true,
      });
      assert.equal(res.storageMode, "supabase");
      assert.equal(res.sourceRef, FAKE_SRC_REF);
      assert.equal(res.targetRef, FAKE_TGT_REF);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("refuses pooler URL without .<project_ref> username", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hinex-iso-noref-"));
    const badPoolerUrl = `postgresql://postgres:${FAKE_TGT_PW}@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`;
    try {
      assert.throws(
        () =>
          assertIsolatedRestoreTarget({
            targetDatabaseUrl: badPoolerUrl,
            sourceDatabaseUrl: FAKE_SRC_DB,
            targetSupabaseUrl: FAKE_TGT_URL,
            targetSupabaseServiceRoleKey: FAKE_TGT_SRK,
            sourceSupabaseUrl: FAKE_SRC_URL,
            backupDir: path.join(tmpDir, "backup"),
            requireSupabaseRefVerification: true,
          }),
        /REFUSED/
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("refuses mismatch between TARGET_DATABASE_URL project_ref and TARGET_SUPABASE_URL project_ref", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hinex-iso-mismatch-"));
    try {
      assert.throws(
        () =>
          assertIsolatedRestoreTarget({
            targetDatabaseUrl: FAKE_TGT_DB,
            sourceDatabaseUrl: FAKE_SRC_DB,
            targetSupabaseUrl: "https://otherref777.supabase.co",
            targetSupabaseServiceRoleKey: FAKE_TGT_SRK,
            sourceSupabaseUrl: FAKE_SRC_URL,
            backupDir: path.join(tmpDir, "backup"),
            requireSupabaseRefVerification: true,
          }),
        /REFUSED/
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("refuses pairing TARGET_SUPABASE_URL with non-Supabase/anonymous DB URL", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hinex-iso-anon-"));
    try {
      assert.throws(
        () =>
          assertIsolatedRestoreTarget({
            targetDatabaseUrl: `postgresql://postgres:${FAKE_TGT_PW}@127.0.0.1:5432/postgres`,
            sourceDatabaseUrl: FAKE_SRC_DB,
            targetSupabaseUrl: FAKE_TGT_URL,
            targetSupabaseServiceRoleKey: FAKE_TGT_SRK,
            sourceSupabaseUrl: FAKE_SRC_URL,
            backupDir: path.join(tmpDir, "backup"),
            requireSupabaseRefVerification: true,
          }),
        /REFUSED/
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("refuses ambiguous storage target when both Supabase Storage and local dir are set without storageMode, and honors explicit mode", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hinex-iso-mode-"));
    const localStorage = path.join(tmpDir, "local-storage");
    const backupDir = path.join(tmpDir, "backup");
    try {
      assert.throws(
        () =>
          assertIsolatedRestoreTarget({
            targetDatabaseUrl: FAKE_TGT_DB,
            sourceDatabaseUrl: FAKE_SRC_DB,
            targetSupabaseUrl: FAKE_TGT_URL,
            targetSupabaseServiceRoleKey: FAKE_TGT_SRK,
            sourceSupabaseUrl: FAKE_SRC_URL,
            targetStorageDir: localStorage,
            backupDir,
            requireSupabaseRefVerification: true,
          }),
        /REFUSED/
      );

      const localChosen = assertIsolatedRestoreTarget({
        targetDatabaseUrl: FAKE_TGT_DB,
        sourceDatabaseUrl: FAKE_SRC_DB,
        targetSupabaseUrl: FAKE_TGT_URL,
        targetSupabaseServiceRoleKey: FAKE_TGT_SRK,
        sourceSupabaseUrl: FAKE_SRC_URL,
        targetStorageDir: localStorage,
        storageMode: "local",
        backupDir,
        requireSupabaseRefVerification: true,
      });
      assert.equal(localChosen.storageMode, "local");

      const supaChosen = assertIsolatedRestoreTarget({
        targetDatabaseUrl: FAKE_TGT_DB,
        sourceDatabaseUrl: FAKE_SRC_DB,
        targetSupabaseUrl: FAKE_TGT_URL,
        targetSupabaseServiceRoleKey: FAKE_TGT_SRK,
        sourceSupabaseUrl: FAKE_SRC_URL,
        targetStorageDir: localStorage,
        storageMode: "supabase",
        backupDir,
        requireSupabaseRefVerification: true,
      });
      assert.equal(supaChosen.storageMode, "supabase");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("verifyLivePostgresIsolation refuses identical system_identifier even when refs differ, and refuses live user mismatch", async () => {
    await assert.rejects(
      () =>
        verifyLivePostgresIsolation({
          sourceDatabaseUrl: FAKE_SRC_DB,
          targetDatabaseUrl: FAKE_TGT_DB,
          expectedSourceRef: FAKE_SRC_REF,
          expectedTargetRef: FAKE_TGT_REF,
          queryServerIdentity: async (dbUrl: string) => ({
            systemIdentifier: "7412345678901234567",
            db: "postgres",
            usr: dbUrl === FAKE_SRC_DB ? `postgres.${FAKE_SRC_REF}` : `postgres.${FAKE_TGT_REF}`,
          }),
        }),
      /REFUSED/
    );

    await assert.rejects(
      () =>
        verifyLivePostgresIsolation({
          sourceDatabaseUrl: FAKE_SRC_DB,
          targetDatabaseUrl: FAKE_TGT_DB,
          expectedSourceRef: FAKE_SRC_REF,
          expectedTargetRef: FAKE_TGT_REF,
          queryServerIdentity: async (dbUrl: string) =>
            dbUrl === FAKE_SRC_DB
              ? {
                  systemIdentifier: "1111111111111111111",
                  db: "postgres",
                  usr: `postgres.${FAKE_SRC_REF}`,
                }
              : {
                  systemIdentifier: "2222222222222222222",
                  db: "postgres",
                  usr: "postgres.wrongref000",
                },
        }),
      /REFUSED/
    );

    const ok = await verifyLivePostgresIsolation({
      sourceDatabaseUrl: FAKE_SRC_DB,
      targetDatabaseUrl: FAKE_TGT_DB,
      expectedSourceRef: FAKE_SRC_REF,
      expectedTargetRef: FAKE_TGT_REF,
      queryServerIdentity: async (dbUrl: string) =>
        dbUrl === FAKE_SRC_DB
          ? {
              systemIdentifier: "1111111111111111111",
              db: "postgres",
              usr: `postgres.${FAKE_SRC_REF}`,
            }
          : {
              systemIdentifier: "2222222222222222222",
              db: "postgres",
              usr: `postgres.${FAKE_TGT_REF}`,
            },
    });
    assert.equal(ok.srcId.systemIdentifier, "1111111111111111111");
    assert.equal(ok.tgtId.systemIdentifier, "2222222222222222222");
  });
});

describe("filterPgRestoreTocLines scope filtering", () => {
  it("keeps public objects incl. multi-word TOC types and strips all Supabase system schemas & dangerous entries", () => {
    const rawToc = [
      "; TOC header",
      "1; 2615 2200 SCHEMA - public postgres",
      "2; 2615 16400 SCHEMA - auth supabase_admin",
      "3; 3079 16401 EXTENSION - uuid-ossp ",
      "4; 3466 16402 EVENT TRIGGER - issue_graphql_placeholder postgres",
      "5; 6104 16403 PUBLICATION - supabase_realtime postgres",
      "6; 6100 16404 SUBSCRIPTION - sub_1 postgres",
      "7; 1417 16405 SERVER - srv_1 postgres",
      "8; 1418 16406 USER MAPPING - um_1 postgres",
      "9; 826 16407 DEFAULT ACL - postgres",
      "10; 1259 16500 TABLE auth users supabase_admin",
      "11; 1259 16501 TABLE storage buckets supabase_storage_admin",
      "12; 1259 16502 TABLE extensions pg_stat_statements postgres",
      "13; 1259 16503 TABLE realtime messages supabase_admin",
      "14; 1259 16504 TABLE _realtime schema_migrations supabase_admin",
      "15; 1259 16505 TABLE pgsodium key pgsodium_keymaker",
      "16; 1259 16506 TABLE vault secrets postgres",
      "17; 1259 16507 TABLE graphql_public schema postgres",
      "18; 1259 16508 TABLE supabase_migrations schema_migrations postgres",
      "19; 1259 16509 TABLE cron job postgres",
      "20; 1259 16510 TABLE net http_request_queue postgres",
      "21; 1259 16600 TABLE public buyer_carts postgres",
      "21a; 0 16600 TABLE DATA public buyer_carts postgres",
      "21b; 0 16500 TABLE DATA auth users supabase_admin",
      "21c; 2604 16600 DEFAULT public buyer_carts id postgres",
      "22; 1259 16601 SEQUENCE public buyer_carts_id_seq postgres",
      "23; 0 0 SEQUENCE SET public buyer_carts_id_seq postgres",
      "24; 0 0 SEQUENCE OWNED BY public buyer_carts_id_seq postgres",
      "25; 1259 16602 INDEX public idx_buyer_carts_user postgres",
      "26; 2606 16603 CONSTRAINT public buyer_carts_pkey postgres",
      "27; 2606 16604 FK CONSTRAINT public buyer_carts_user_fkey postgres",
      "28; 1259 16605 MATERIALIZED VIEW public mv_sales_summary postgres",
      "29; 0 16606 MATERIALIZED VIEW DATA public mv_sales_summary postgres",
      "30; 0 0 ACL - TABLE public buyer_carts postgres",
      "31; 0 0 COMMENT - TABLE public buyer_carts postgres",
    ].join("\n");

    const filtered = filterPgRestoreTocLines(rawToc);
    assert.match(filtered, /TABLE public buyer_carts/);
    assert.match(filtered, /TABLE DATA public buyer_carts/);
    assert.match(filtered, /DEFAULT public buyer_carts id/);
    assert.match(filtered, /SEQUENCE public buyer_carts_id_seq/);
    assert.match(filtered, /SEQUENCE SET public buyer_carts_id_seq/);
    assert.match(filtered, /SEQUENCE OWNED BY public buyer_carts_id_seq/);
    assert.match(filtered, /INDEX public idx_buyer_carts_user/);
    assert.match(filtered, /CONSTRAINT public buyer_carts_pkey/);
    assert.match(filtered, /FK CONSTRAINT public buyer_carts_user_fkey/);
    assert.match(filtered, /MATERIALIZED VIEW public mv_sales_summary/);
    assert.match(filtered, /MATERIALIZED VIEW DATA public mv_sales_summary/);

    for (const forbidden of [
      "SCHEMA - public",
      "SCHEMA - auth",
      "EXTENSION",
      "EVENT TRIGGER",
      "PUBLICATION",
      "SUBSCRIPTION",
      "SERVER",
      "USER MAPPING",
      "DEFAULT ACL",
      "TABLE DATA auth",
      "TABLE auth",
      "TABLE storage",
      "TABLE extensions",
      "TABLE realtime",
      "TABLE _realtime",
      "TABLE pgsodium",
      "TABLE vault",
      "TABLE graphql_public",
      "TABLE supabase_migrations",
      "TABLE cron",
      "TABLE net",
      "ACL - TABLE",
      "COMMENT - TABLE",
    ]) {
      assert.ok(!filtered.includes(forbidden), `Forbidden TOC entry leaked: ${forbidden}`);
    }
  });

  it("resolvePgExecutable finds PG_BIN_DIR override and well-known PG 17 dir when absent from PATH", () => {
    const tmpBin = fs.mkdtempSync(path.join(os.tmpdir(), "hinex-pg-bin-"));
    try {
      const dummyExe = path.join(tmpBin, process.platform === "win32" ? "pg_dump.exe" : "pg_dump");
      fs.writeFileSync(dummyExe, "stub");
      const fromOverride = resolvePgExecutable("pg_dump", {
        env: { PG_BIN_DIR: tmpBin, PATH: "" },
        wellKnownDirs: [],
      });
      assert.equal(fromOverride, dummyExe);

      const fallbackDir = "C:\\MockPg17\\bin";
      const expectedFallback = path.join(
        fallbackDir,
        process.platform === "win32" ? "pg_restore.exe" : "pg_restore"
      );
      const fromWellKnown = resolvePgExecutable("pg_restore", {
        env: { PATH: "" },
        wellKnownDirs: [fallbackDir],
        existsSync: (p: string) => p === expectedFallback,
      });
      assert.equal(fromWellKnown, expectedFallback);
    } finally {
      fs.rmSync(tmpBin, { recursive: true, force: true });
    }
  });
});

describe("Supabase Storage restore target + buyer_carts post-restore verification", () => {
  function setupFakeBackupDir(baseDir: string, mediaAssets: Array<{
    id: string;
    bucket: string;
    object_path: string;
    sha256_hex: string;
    byteSize: number;
    content: Buffer;
  }>) {
    const backupDir = path.join(baseDir, "backup");
    fs.mkdirSync(path.join(backupDir, "storage-files"), { recursive: true });
    const dumpBytes = Buffer.from("PGDMP-fake");
    fs.writeFileSync(path.join(backupDir, "db.dump"), dumpBytes);

    const tableCounts: Record<string, number> = {};
    for (const tbl of CORE_SNAPSHOT_TABLES) {
      tableCounts[tbl] = tbl === "buyer_carts" ? 3 : tbl === "orders" ? 2 : 0;
    }

    const storageManifestAssets = [];
    for (const asset of mediaAssets) {
      const localAbs = path.join(
        backupDir,
        "storage-files",
        asset.bucket,
        ...asset.object_path.split("/")
      );
      fs.mkdirSync(path.dirname(localAbs), { recursive: true });
      fs.writeFileSync(localAbs, asset.content);
      storageManifestAssets.push({
        id: asset.id,
        storage_bucket: asset.bucket,
        storage_path: asset.object_path,
        mime_type: "image/png",
        sha256_hex: asset.sha256_hex,
        size_bytes: asset.byteSize,
      });
    }

    const manifest = {
      schema_version: 1,
      snapshot_id: "00000000-00000001-1",
      db_dump_file: "db.dump",
      db_dump_sha256: sha256Hex(dumpBytes),
      source_database: redactDatabaseTarget(FAKE_SRC_DB),
      table_counts: tableCounts,
      total_media_assets: storageManifestAssets.length,
      media_assets: storageManifestAssets,
    };
    fs.writeFileSync(path.join(backupDir, "manifest.json"), JSON.stringify(manifest, null, 2));
    return { backupDir, tableCounts, storageManifestAssets };
  }

  it("createSupabaseStorageTarget ensures private/public buckets, uploads with upsert, and verifies downloaded bytes", async () => {
    const fakeClient = createFakeSupabaseClient();
    const target = await createSupabaseStorageTarget({
      supabaseUrl: FAKE_TGT_URL,
      serviceRoleKey: FAKE_TGT_SRK,
      supabaseClient: fakeClient as never,
    });

    assert.equal(fakeClient.buckets.get("hinex-private")?.public, false);
    assert.equal(fakeClient.buckets.get("hinex-public")?.public, true);

    const payload = Buffer.from("receipt-png-bytes");
    const assetSpec = {
      storage_bucket: "hinex-private",
      storage_path: "orders/ord-1/proof.png",
      mime_type: "image/png",
    };
    await target.uploadAsset(assetSpec, payload);

    const readBack = await target.readTargetStorageBytes(assetSpec);
    assert.ok(readBack, "expected downloaded bytes");
    assert.equal(sha256Hex(readBack), sha256Hex(payload));
  });

  it("runRestorePipeline passes end-to-end with Supabase Storage mock and verifies buyer_carts count", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hinex-e2e-supa-"));
    try {
      const privBytes = Buffer.from("private-proof-data");
      const pubBytes = Buffer.from("public-product-image");
      const { backupDir, tableCounts, storageManifestAssets } = setupFakeBackupDir(tmpDir, [
        {
          id: "asset-priv-1",
          bucket: "hinex-private",
          object_path: "proofs/p1.png",
          sha256_hex: sha256Hex(privBytes),
          byteSize: privBytes.length,
          content: privBytes,
        },
        {
          id: "asset-pub-1",
          bucket: "hinex-public",
          object_path: "products/item1.png",
          sha256_hex: sha256Hex(pubBytes),
          byteSize: pubBytes.length,
          content: pubBytes,
        },
      ]);

      const fakeClient = createFakeSupabaseClient();
      const targetStorage = await createSupabaseStorageTarget({
        supabaseUrl: FAKE_TGT_URL,
        serviceRoleKey: FAKE_TGT_SRK,
        supabaseClient: fakeClient as never,
      });

      const result = await runRestorePipeline({
        backupDir,
        targetDatabaseUrl: FAKE_TGT_DB,
        sourceDatabaseUrl: FAKE_SRC_DB,
        targetSupabaseUrl: FAKE_TGT_URL,
        targetSupabaseServiceRoleKey: FAKE_TGT_SRK,
        sourceSupabaseUrl: FAKE_SRC_URL,
        storageMode: "supabase",
        requireSupabaseRefVerification: true,
        verifyLiveIsolation: async () => ({
          srcId: { systemIdentifier: "111", db: "postgres", usr: `postgres.${FAKE_SRC_REF}` },
          tgtId: { systemIdentifier: "222", db: "postgres", usr: `postgres.${FAKE_TGT_REF}` },
        }),
        restoreDatabase: async () => {},
        uploadAsset: targetStorage.uploadAsset,
        readRestoredTableCounts: async () => ({ ...tableCounts }),
        readRestoredMediaAssets: async () => storageManifestAssets,
        readTargetStorageBytes: targetStorage.readTargetStorageBytes,
      });

      assert.equal(result.storageMode, "supabase");
      assert.equal(result.verifiedTables, CORE_SNAPSHOT_TABLES.length);
      assert.equal(result.verifiedLinks, 2);
      assert.ok(fakeClient.calls.some((c) => c.startsWith("download:hinex-private:proofs/p1.png")));
      assert.ok(fakeClient.calls.some((c) => c.startsWith("download:hinex-public:products/item1.png")));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("runRestorePipeline detects tampered Storage download-back SHA-256 and buyer_carts row mismatch", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hinex-e2e-fail-"));
    try {
      const privBytes = Buffer.from("private-proof-data");
      const { backupDir, tableCounts, storageManifestAssets } = setupFakeBackupDir(tmpDir, [
        {
          id: "asset-priv-1",
          bucket: "hinex-private",
          object_path: "proofs/p1.png",
          sha256_hex: sha256Hex(privBytes),
          byteSize: privBytes.length,
          content: privBytes,
        },
      ]);

      // Case 1: Tampered Storage download-back
      const tamperedClient = createFakeSupabaseClient({ tamperDownload: true });
      const tamperedTarget = await createSupabaseStorageTarget({
        supabaseUrl: FAKE_TGT_URL,
        serviceRoleKey: FAKE_TGT_SRK,
        supabaseClient: tamperedClient as never,
      });

      await assert.rejects(
        () =>
          runRestorePipeline({
            backupDir,
            targetDatabaseUrl: FAKE_TGT_DB,
            sourceDatabaseUrl: FAKE_SRC_DB,
            targetSupabaseUrl: FAKE_TGT_URL,
            targetSupabaseServiceRoleKey: FAKE_TGT_SRK,
            sourceSupabaseUrl: FAKE_SRC_URL,
            storageMode: "supabase",
            requireSupabaseRefVerification: true,
            verifyLiveIsolation: async () => ({
              srcId: { systemIdentifier: "111", db: "postgres", usr: `postgres.${FAKE_SRC_REF}` },
              tgtId: { systemIdentifier: "222", db: "postgres", usr: `postgres.${FAKE_TGT_REF}` },
            }),
            restoreDatabase: async () => {},
            uploadAsset: tamperedTarget.uploadAsset,
            readRestoredTableCounts: async () => ({ ...tableCounts }),
            readRestoredMediaAssets: async () => storageManifestAssets,
            readTargetStorageBytes: tamperedTarget.readTargetStorageBytes,
          }),
        /Post-restore SHA-256 mismatch/
      );

      // Case 2: buyer_carts count mismatch
      const goodClient = createFakeSupabaseClient();
      const goodTarget = await createSupabaseStorageTarget({
        supabaseUrl: FAKE_TGT_URL,
        serviceRoleKey: FAKE_TGT_SRK,
        supabaseClient: goodClient as never,
      });
      await assert.rejects(
        () =>
          runRestorePipeline({
            backupDir,
            targetDatabaseUrl: FAKE_TGT_DB,
            sourceDatabaseUrl: FAKE_SRC_DB,
            targetSupabaseUrl: FAKE_TGT_URL,
            targetSupabaseServiceRoleKey: FAKE_TGT_SRK,
            sourceSupabaseUrl: FAKE_SRC_URL,
            storageMode: "supabase",
            requireSupabaseRefVerification: true,
            verifyLiveIsolation: async () => ({
              srcId: { systemIdentifier: "111", db: "postgres", usr: `postgres.${FAKE_SRC_REF}` },
              tgtId: { systemIdentifier: "222", db: "postgres", usr: `postgres.${FAKE_TGT_REF}` },
            }),
            restoreDatabase: async () => {},
            uploadAsset: goodTarget.uploadAsset,
            readRestoredTableCounts: async () => ({ ...tableCounts, buyer_carts: 1 }),
            readRestoredMediaAssets: async () => storageManifestAssets,
            readTargetStorageBytes: goodTarget.readTargetStorageBytes,
          }),
        /Post-restore count mismatch on table buyer_carts/
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
