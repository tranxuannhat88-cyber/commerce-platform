import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CORE_SNAPSHOT_TABLES,
  checkMissedRuns,
  executePgDump,
  pruneExpiredBackups,
  runBackupPipeline,
  sha256Buffer,
  verifyBackupDirectory,
} from "../../scripts/backup-hinex-staging.mjs";
import {
  assertIsolatedRestoreTarget,
  runRestorePipeline,
} from "../../scripts/restore-hinex-staging.mjs";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("3B: consistent backup stages in .tmp, verifies 100% SHA-256, promotes to YYYY-MM-DD, and prunes >14 days only after success", async () => {
  const backupRoot = makeTempDir("hinex-backup-3b-");
  try {
    // Seed an old backup (> 14 days old) and a recent backup (5 days old)
    const oldDir = path.join(backupRoot, "2026-11-01");
    const recentDir = path.join(backupRoot, "2026-11-15");
    fs.mkdirSync(oldDir, { recursive: true });
    fs.mkdirSync(recentDir, { recursive: true });
    fs.writeFileSync(path.join(oldDir, "marker.txt"), "old");
    fs.writeFileSync(path.join(recentDir, "marker.txt"), "recent");

    const fileA = Buffer.from("product-image-bytes-A");
    const fileB = Buffer.from("order-qr-bytes-B");
    const assets = [
      {
        id: "ma_1",
        actor_id: "actor_1",
        store_id: "store_1",
        product_id: "prod_1",
        order_id: null,
        visibility: "PUBLIC_STOREFRONT",
        storage_bucket: "hinex-public",
        storage_path: "stores/store_1/prod_1.png",
        mime_type: "image/png",
        byte_size: fileA.length,
        sha256_hex: sha256Buffer(fileA),
        status: "ACTIVE",
      },
      {
        id: "ma_2",
        actor_id: "actor_1",
        store_id: "store_1",
        product_id: null,
        order_id: "ord_1",
        visibility: "PRIVATE_ORDER_QR",
        storage_bucket: "hinex-private",
        storage_path: "orders/ord_1/qr.png",
        mime_type: "image/png",
        byte_size: fileB.length,
        sha256_hex: sha256Buffer(fileB),
        status: "ACTIVE",
      },
    ];
    const filesMap = new Map([
      ["ma_1", fileA],
      ["ma_2", fileB],
    ]);

    const now = new Date("2026-11-20T02:00:00.000Z");
    const res = await runBackupPipeline({
      backupRoot,
      retentionDays: 14,
      now,
      fetchSnapshot: async () => ({
        isolation: "REPEATABLE READ",
        dumpBuffer: Buffer.from("-- consistent pg snapshot"),
        tableCounts: { stores: 1, products: 1, orders: 1, media_assets: 2 },
        mediaAssets: assets,
      }),
      downloadAsset: async (asset) => filesMap.get(asset.id),
    });

    assert.equal(res.ok, true);
    assert.equal(res.verifiedFiles, 2);
    assert.deepEqual(res.prunedDirs, ["2026-11-01"]);
    assert.equal(fs.existsSync(oldDir), false, "backup >14 days should be pruned after success");
    assert.equal(fs.existsSync(recentDir), true, "backup <=14 days must be retained");
    assert.equal(fs.existsSync(path.join(backupRoot, "2026-11-20", "manifest.json")), true);

    const check = verifyBackupDirectory(path.join(backupRoot, "2026-11-20"));
    assert.equal(check.ok, true);
    assert.equal(check.verifiedFiles, 2);
  } finally {
    fs.rmSync(backupRoot, { recursive: true, force: true });
  }
});

test("3B: failed backup (SHA-256 mismatch) does NOT overwrite existing good backup and does NOT prune >14 days", async () => {
  const backupRoot = makeTempDir("hinex-backup-fail-");
  try {
    const oldDir = path.join(backupRoot, "2026-10-01");
    fs.mkdirSync(oldDir, { recursive: true });

    const goodFile = Buffer.from("good-bytes");
    const asset = {
      id: "ma_good",
      actor_id: "actor_1",
      visibility: "PUBLIC_STOREFRONT",
      storage_bucket: "hinex-public",
      storage_path: "a.png",
      mime_type: "image/png",
      byte_size: goodFile.length,
      sha256_hex: sha256Buffer(goodFile),
      status: "ACTIVE",
    };

    const day1 = new Date("2026-11-20T02:00:00.000Z");
    await runBackupPipeline({
      backupRoot,
      retentionDays: 14,
      now: day1,
      fetchSnapshot: async () => ({
        dumpBuffer: Buffer.from("good-dump-v1"),
        tableCounts: { media_assets: 1 },
        mediaAssets: [asset],
      }),
      downloadAsset: async () => goodFile,
    });

    // Re-create >14d dir to verify a failed run will NOT prune it
    fs.mkdirSync(oldDir, { recursive: true });

    // Second run on same day fails checksum verification
    const day1Retry = new Date("2026-11-20T03:00:00.000Z");
    await assert.rejects(
      () =>
        runBackupPipeline({
          backupRoot,
          retentionDays: 14,
          now: day1Retry,
          fetchSnapshot: async () => ({
            dumpBuffer: Buffer.from("corrupted-attempt"),
            tableCounts: { media_assets: 1 },
            mediaAssets: [asset],
          }),
          downloadAsset: async () => Buffer.from("tampered-bytes"),
        }),
      /SHA-256 mismatch/
    );

    // Good backup is completely intact
    const goodCheck = verifyBackupDirectory(path.join(backupRoot, "2026-11-20"));
    assert.equal(goodCheck.ok, true);
    assert.equal(
      fs.readFileSync(path.join(backupRoot, "2026-11-20", "db.dump"), "utf8"),
      "good-dump-v1"
    );
    // Old dir was NOT pruned because the new backup failed
    assert.equal(fs.existsSync(oldDir), true);
    // No .tmp left behind
    const leftoverTmp = fs.readdirSync(backupRoot).filter((n) => n.endsWith(".tmp"));
    assert.equal(leftoverTmp.length, 0);
  } finally {
    fs.rmSync(backupRoot, { recursive: true, force: true });
  }
});

test("3C: checkMissedRuns detects missed days on startup, sets rpo24hMet=false, and runs catch-up backup", async () => {
  const backupRoot = makeTempDir("hinex-backup-3c-");
  try {
    await runBackupPipeline({
      backupRoot,
      now: new Date("2026-11-17T02:00:00.000Z"),
      fetchSnapshot: async () => ({
        dumpBuffer: Buffer.from("day17"),
        tableCounts: { media_assets: 0 },
        mediaAssets: [],
      }),
      downloadAsset: async () => Buffer.alloc(0),
    });

    // Machine was off on Nov 18 & Nov 19, boots back on Nov 20
    const bootNow = new Date("2026-11-20T09:15:00.000Z");
    const missed = checkMissedRuns({ backupRoot, now: bootNow });
    assert.equal(missed.missed, true);
    assert.equal(missed.status, "MISSED_RUN_DETECTED");
    assert.equal(missed.rpo24hMet, false);
    assert.ok(missed.daysMissed >= 2);

    const catchUp = await runBackupPipeline({
      backupRoot,
      now: bootNow,
      fetchSnapshot: async () => ({
        dumpBuffer: Buffer.from("day20-catchup"),
        tableCounts: { media_assets: 0 },
        mediaAssets: [],
      }),
      downloadAsset: async () => Buffer.alloc(0),
    });
    assert.equal(catchUp.missedInfo.missed, true);
    assert.equal(catchUp.missedInfo.rpo24hMet, false);
    assert.equal(fs.existsSync(path.join(backupRoot, "2026-11-20", "db.dump")), true);

    const statusJson = JSON.parse(
      fs.readFileSync(path.join(backupRoot, "backup-status.json"), "utf8")
    );
    assert.equal(statusJson.status, "SUCCESS");
    assert.equal(statusJson.missed_run_detected, true);
    assert.equal(statusJson.rpo_24h_met, false);
  } finally {
    fs.rmSync(backupRoot, { recursive: true, force: true });
  }
});

test("3B restore: refuses overwriting source DB and verifies restored counts + 100% DB<->storage links", async () => {
  const backupRoot = makeTempDir("hinex-restore-src-");
  const targetStorageDir = makeTempDir("hinex-restore-dst-");
  try {
    const img = Buffer.from("verified-asset-bytes");
    const asset = {
      id: "ma_r1",
      actor_id: "actor_1",
      store_id: "store_1",
      product_id: "prod_1",
      order_id: null,
      visibility: "PUBLIC_STOREFRONT",
      storage_bucket: "hinex-public",
      storage_path: "stores/store_1/img.png",
      mime_type: "image/png",
      byte_size: img.length,
      sha256_hex: sha256Buffer(img),
      status: "ACTIVE",
    };

    await runBackupPipeline({
      backupRoot,
      now: new Date("2026-11-20T02:00:00.000Z"),
      fetchSnapshot: async () => ({
        dumpBuffer: Buffer.from("dump-restore-test"),
        tableCounts: { stores: 1, media_assets: 1 },
        mediaAssets: [asset],
      }),
      downloadAsset: async () => img,
    });

    const backupDir = path.join(backupRoot, "2026-11-20");

    // Must refuse overwriting source DB
    assert.throws(
      () =>
        assertIsolatedRestoreTarget({
          targetDatabaseUrl: "postgresql://postgres:pw@db.example.com:5432/postgres",
          sourceDatabaseUrl: "postgresql://postgres:other@db.example.com:5432/postgres?sslmode=require",
          targetStorageDir,
          backupDir,
        }),
      /REFUSED: target database/
    );

    const restoredCounts = { stores: 1, media_assets: 1 };
    const restoreRes = await runRestorePipeline({
      backupDir,
      targetDatabaseUrl: "postgresql://postgres:pw@isolated-db.example.com:5432/hinex_restore_test",
      sourceDatabaseUrl: "postgresql://postgres:pw@source-db.example.com:5432/postgres",
      targetStorageDir,
      restoreDatabase: async () => {},
      uploadAsset: async (a, bytes) => {
        const dest = path.join(targetStorageDir, a.storage_bucket, ...a.storage_path.split("/"));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, bytes);
      },
      readRestoredTableCounts: async () => restoredCounts,
      readRestoredMediaAssets: async () => [asset],
      readTargetStorageBytes: async (a) => {
        const file = path.join(targetStorageDir, a.storage_bucket, ...a.storage_path.split("/"));
        return fs.existsSync(file) ? fs.readFileSync(file) : null;
      },
    });

    assert.equal(restoreRes.ok, true);
    assert.equal(restoreRes.verifiedTables, 2);
    assert.equal(restoreRes.verifiedLinks, 1);

    // If a DB<->storage link is broken after restore, verification must fail
    await assert.rejects(
      () =>
        runRestorePipeline({
          backupDir,
          targetDatabaseUrl: "postgresql://postgres:pw@isolated-db.example.com:5432/hinex_restore_test",
          sourceDatabaseUrl: "postgresql://postgres:pw@source-db.example.com:5432/postgres",
          targetStorageDir,
          restoreDatabase: async () => {},
          uploadAsset: async () => {},
          readRestoredTableCounts: async () => restoredCounts,
          readRestoredMediaAssets: async () => [asset],
          readTargetStorageBytes: async () => null,
        }),
      /broken DB<->storage link/
    );
  } finally {
    fs.rmSync(backupRoot, { recursive: true, force: true });
    fs.rmSync(targetStorageDir, { recursive: true, force: true });
  }
});

test("Điểm 6: CORE_SNAPSHOT_TABLES covers all 37 schema tables (including buyer_carts) and pg_dump failure marks FAILED without JSON fallback or pruning", async () => {
  assert.equal(CORE_SNAPSHOT_TABLES.length, 37);
  for (const required of [
    "users",
    "auth_sessions",
    "organizations",
    "organization_members",
    "subscriptions",
    "billing_orders",
    "billing_invoices",
    "media_assets",
    "idempotency_records",
    "buyer_carts",
  ]) {
    assert.ok(CORE_SNAPSHOT_TABLES.includes(required), `Missing table ${required}`);
  }

  assert.throws(
    () =>
      executePgDump({
        snapshotId: "00000003-00000001-1",
        databaseUrl: "postgresql://postgres:pw@localhost:5432/postgres",
        execDump: () => {
          throw new Error("pg_dump: command not found");
        },
      }),
    /pg_dump failed \(partial JSON fallback disabled\)/
  );

  const backupRoot = makeTempDir("hinex-backup-pgdump-fail-");
  try {
    const oldDir = path.join(backupRoot, "2026-10-01");
    fs.mkdirSync(oldDir, { recursive: true });

    await runBackupPipeline({
      backupRoot,
      retentionDays: 14,
      now: new Date("2026-11-20T02:00:00.000Z"),
      fetchSnapshot: async () => ({
        dumpBuffer: Buffer.from("good-pg-dump-v1"),
        tableCounts: { users: 1 },
        mediaAssets: [],
      }),
      downloadAsset: async () => Buffer.alloc(0),
    });
    fs.mkdirSync(oldDir, { recursive: true });

    await assert.rejects(
      () =>
        runBackupPipeline({
          backupRoot,
          retentionDays: 14,
          now: new Date("2026-11-20T04:00:00.000Z"),
          fetchSnapshot: async () => {
            throw new Error("pg_dump failed (partial JSON fallback disabled)");
          },
          downloadAsset: async () => Buffer.alloc(0),
        }),
      /pg_dump failed/
    );

    const statusJson = JSON.parse(fs.readFileSync(path.join(backupRoot, "backup-status.json"), "utf8"));
    assert.equal(statusJson.status, "FAILED");
    assert.equal(fs.readFileSync(path.join(backupRoot, "2026-11-20", "db.dump"), "utf8"), "good-pg-dump-v1");
    assert.equal(fs.existsSync(oldDir), true, "old backups must not be pruned on failed backup");
  } finally {
    fs.rmSync(backupRoot, { recursive: true, force: true });
  }
});

test("Điểm 6: RPO 24h is false on initial run (no prior backup) and when interval exceeds 24h", async () => {
  const backupRoot = makeTempDir("hinex-backup-rpo-");
  try {
    const initial = checkMissedRuns({ backupRoot, now: new Date("2026-11-20T02:00:00.000Z") });
    assert.equal(initial.status, "INITIAL_RUN");
    assert.equal(initial.rpo24hMet, false);

    await runBackupPipeline({
      backupRoot,
      now: new Date("2026-11-20T02:00:00.000Z"),
      fetchSnapshot: async () => ({
        dumpBuffer: Buffer.from("initial-dump"),
        tableCounts: { users: 1 },
        mediaAssets: [],
      }),
      downloadAsset: async () => Buffer.alloc(0),
    });

    const within24h = checkMissedRuns({ backupRoot, now: new Date("2026-11-21T01:00:00.000Z") });
    assert.equal(within24h.rpo24hMet, true);

    const over24h = checkMissedRuns({ backupRoot, now: new Date("2026-11-21T03:00:00.000Z") });
    assert.equal(over24h.rpo24hMet, false);
    assert.equal(over24h.missed, true);
  } finally {
    fs.rmSync(backupRoot, { recursive: true, force: true });
  }
});
