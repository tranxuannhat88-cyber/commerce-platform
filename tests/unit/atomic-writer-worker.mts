import { workerData } from "node:worker_threads";
import { AtomicJsonStore } from "../../lib/server/atomic-json-store.ts";
const store = new AtomicJsonStore(workerData.file, () => ({ count: 0 }));
for (let i = 0; i < workerData.iterations; i++) store.transact((db) => { db.count += 1; });