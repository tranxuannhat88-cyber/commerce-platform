import { PendingOperationError, readPendingOperation, resolveOperation, getOrCreateOperation, type KeyValueStorage } from "./durable-operation.ts";
import { rememberServerRevision } from "./server-revision.ts";

export class PreviousOperationRecoveredError extends Error {
  readonly code = "PREVIOUS_OPERATION_RECOVERED";
  readonly result?: unknown;
  constructor(result?: unknown) {
    super("Đã xác minh yêu cầu trước bằng chính nội dung và mã thao tác đã lưu. Thao tác mới chưa được gửi; kiểm tra kết quả rồi bấm lại nếu vẫn cần.");
    this.result = result;
  }
}

export async function getOperationOrRecover(storage: KeyValueStorage, action: string, scope: string, path: string, payload: unknown) {
  try {
    return getOrCreateOperation(storage, action, scope, payload, () => crypto.randomUUID());
  } catch (error) {
    if (!(error instanceof PendingOperationError) || !error.storage_key) throw error;
    const pending = readPendingOperation(storage, action, scope);
    if (!pending) throw error;
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ ...(pending.payload_snapshot as any), client_operation_id: pending.operation_id }) });
    const result = await response.json().catch(() => null);
    const hasResult = !!(result?.order || result?.request || result?.quotation || result?.result || result?.ledger_entry || result?.product || result?.offer || result?.expense);
    if (!response.ok || !hasResult) {
      if (response.status > 0 && response.status < 500 && response.status !== 408 && !["IN_PROGRESS", "STORAGE_OR_SERVER_ERROR"].includes(result?.code)) resolveOperation(storage, pending, "REJECTED");
      throw new Error(result?.code || "PREVIOUS_OPERATION_RESULT_UNKNOWN");
    }
    rememberServerRevision(storage, result.revision);
    resolveOperation(storage, pending, "COMMITTED");
    throw new PreviousOperationRecoveredError(result);
  }
}
