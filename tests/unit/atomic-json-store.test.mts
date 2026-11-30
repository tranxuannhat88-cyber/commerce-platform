import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { AtomicJsonStore } from "../../lib/server/atomic-json-store.ts";

function tempDir() { return mkdtempSync(path.join(tmpdir(), "hinex-atomic-")); }

function runWorker(file: string, iterations: number) {
  return new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL("./atomic-writer-worker.mts", import.meta.url), {
      workerData: { file, iterations },
      execArgv: ["--experimental-strip-types"],
    });
    worker.once("error", reject);
    worker.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`worker exit ${code}`)));
  });
}

test("concurrent writers serialize updates without lost increments", async () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, "state.json");
    const store = new AtomicJsonStore(file, () => ({ count: 0 }));
    store.transact((db) => db.count++);
    await Promise.all(Array.from({ length: 4 }, () => runWorker(file, 12)));
    assert.equal(store.read().count, 49);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("failed persistence leaves committed JSON unchanged", () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, "state.json");
    const normal = new AtomicJsonStore(file, () => ({ count: 7 }));
    normal.transact(() => undefined);
    const failing = new AtomicJsonStore(file, () => ({ count: 0 }), { beforeCommit: () => { throw new Error("injected disk failure"); } });
    assert.throws(() => failing.transact((db) => { db.count = 99; }), /injected disk failure/);
    assert.equal(normal.read().count, 7);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});