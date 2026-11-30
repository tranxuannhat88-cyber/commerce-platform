import type { KeyValueStorage } from "./durable-operation";
let trustedServerRevision = 0;

export function rememberServerRevision(_storage: KeyValueStorage, revision: unknown): number {
  if (!Number.isSafeInteger(revision) || Number(revision) < 0) return trustedServerRevision;
  trustedServerRevision = Math.max(trustedServerRevision, Number(revision));
  return trustedServerRevision;
}

export function shouldApplyServerSnapshot(_storage: KeyValueStorage, revision: unknown): boolean {
  if (!Number.isSafeInteger(revision) || Number(revision) < 0) return false;
  if (Number(revision) < trustedServerRevision) return false;
  rememberServerRevision(_storage, revision);
  return true;
}

export function getTrustedServerRevision(): number {
  return trustedServerRevision;
}

export function resetTrustedRevisionForTests() { trustedServerRevision = 0; }
