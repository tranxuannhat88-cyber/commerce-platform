export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export class PendingOperationError extends Error {
  readonly code = "PENDING_OPERATION_UNRESOLVED";
  readonly operation_id?: string;
  readonly storage_key?: string;
  readonly payload_snapshot?: unknown;
  constructor(operation?: { operation_id?: string; storage_key?: string; payload_snapshot?: unknown }) {
    super("A previous operation has an unknown result. Recover it before starting a changed operation.");
    this.operation_id = operation?.operation_id;
    this.storage_key = operation?.storage_key;
    this.payload_snapshot = operation?.payload_snapshot;
  }
}

function normalize(value: unknown): unknown { return JSON.parse(JSON.stringify(value)); }
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable((value as any)[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

export function getOrCreateOperation(storage: KeyValueStorage, action: string, scope: string, payload: unknown, createId: () => string) {
  const storageKey = `hinex.local.pending.${action}.${scope}`;
  const normalizedPayload = normalize(payload);
  const payloadText = stable(normalizedPayload);
  const raw = storage.getItem(storageKey);
  if (raw) {
    let current: { operation_id?: string; payload_text?: string; payload_snapshot?: unknown; state?: string };
    try { current = JSON.parse(raw); } catch { throw new PendingOperationError(); }
    if (!current.operation_id || current.state !== "PENDING") throw new PendingOperationError();
    if (current.payload_text !== payloadText) throw new PendingOperationError({ operation_id: current.operation_id, storage_key: storageKey, payload_snapshot: current.payload_snapshot });
    return { operation_id: current.operation_id, storage_key: storageKey, payload_text: payloadText, reused: true };
  }
  const operation_id = createId();
  storage.setItem(storageKey, JSON.stringify({ operation_id, payload_text: payloadText, payload_snapshot: normalizedPayload, state: "PENDING" }));
  return { operation_id, storage_key: storageKey, payload_text: payloadText, reused: false };
}

export function readPendingOperation(storage: KeyValueStorage, action: string, scope: string) {
  const storage_key = `hinex.local.pending.${action}.${scope}`;
  const raw = storage.getItem(storage_key);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (!value.operation_id || value.state !== "PENDING" || value.payload_snapshot === undefined) throw new Error("INVALID_PENDING_RECORD");
    return { operation_id: value.operation_id as string, storage_key, payload_snapshot: value.payload_snapshot as unknown };
  } catch { throw new PendingOperationError({ storage_key }); }
}

export function resolveOperation(storage: KeyValueStorage, operation: { storage_key: string; operation_id: string }, _outcome: "COMMITTED" | "REJECTED") {
  const raw = storage.getItem(operation.storage_key);
  if (!raw) return;
  try {
    const current = JSON.parse(raw);
    if (current.operation_id === operation.operation_id) storage.removeItem(operation.storage_key);
  } catch { /* keep corrupt record blocking future creation */ }
}

export function stablePayload(value: unknown) { return stable(normalize(value)); }
