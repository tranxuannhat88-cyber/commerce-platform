import test from "node:test";
import assert from "node:assert/strict";
import { rememberServerRevision, shouldApplyServerSnapshot, resetTrustedRevisionForTests } from "../../lib/client/server-revision.ts";

class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

test("a delayed pre-command snapshot cannot rewind the version confirmed by a command response", () => {
  resetTrustedRevisionForTests();
  const storage = new MemoryStorage();
  assert.equal(shouldApplyServerSnapshot(storage, 12), true);
  rememberServerRevision(storage, 13);
  assert.equal(shouldApplyServerSnapshot(storage, 12), false);
  assert.equal(shouldApplyServerSnapshot(storage, 13), true);
});

test("a persisted stale or forged cache revision does not block fresh server state after reload", () => {
  resetTrustedRevisionForTests();
  const storage = new MemoryStorage();
  storage.setItem("hinex.local.server_revision", "999");
  assert.equal(shouldApplyServerSnapshot(storage, 1), true);
  assert.equal(rememberServerRevision(storage, 20), 20);
  assert.equal(rememberServerRevision(storage, 19), 20);
  assert.equal(shouldApplyServerSnapshot(storage, "21"), false);
  assert.equal(shouldApplyServerSnapshot(storage, Number.MAX_SAFE_INTEGER + 1), false);
});
