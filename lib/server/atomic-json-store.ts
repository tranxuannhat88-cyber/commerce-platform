import fs from "node:fs";
import path from "node:path";

export type AtomicJsonStoreOptions<T> = {
  beforeCommit?: (draft: T) => void;
  lockTimeoutMs?: number;
};

export class AtomicJsonStore<T extends object> {
  private readonly lockFile: string;
  private readonly lockTimeoutMs: number;
  private readonly file: string;
  private readonly defaults: () => T;
  private readonly options: AtomicJsonStoreOptions<T>;

  constructor(file: string, defaults: () => T, options: AtomicJsonStoreOptions<T> = {}) {
    this.file = file;
    this.defaults = defaults;
    this.options = options;
    this.lockFile = `${file}.lock`;
    this.lockTimeoutMs = options.lockTimeoutMs ?? 10_000;
  }
  read(): T {
    try {
      return JSON.parse(fs.readFileSync(this.file, "utf8")) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return this.defaults();
      throw error;
    }
  }

  transact<R>(mutate: (draft: T) => R): R {
    const release = this.acquireLock();
    try {
      const current = this.read();
      const draft = structuredClone(current) as T;
      const result = mutate(draft);
      this.options.beforeCommit?.(draft);
      this.commit(draft);
      return result;
    } finally {
      release();
    }
  }

  private acquireLock(): () => void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const deadline = Date.now() + this.lockTimeoutMs;
    const sleeper = new Int32Array(new SharedArrayBuffer(4));

    while (Date.now() < deadline) {
      try {
        const fd = fs.openSync(this.lockFile, "wx", 0o600);
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, created_at: Date.now() }));
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        return () => {
          try { fs.unlinkSync(this.lockFile); } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          }
        };
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        // Windows may report EPERM for wx against an existing lock; its removal can race existsSync.
        if (code !== "EEXIST" && code !== "EPERM") throw error;
        this.removeStaleLock();
        Atomics.wait(sleeper, 0, 0, 10);
      }
    }
    throw new Error("DB_LOCK_TIMEOUT");
  }

  private removeStaleLock() {
    try {
      const lock = JSON.parse(fs.readFileSync(this.lockFile, "utf8")) as { pid?: number; created_at?: number };
      if (!lock.created_at || Date.now() - lock.created_at < 30_000) return;
      try {
        if (lock.pid) process.kill(lock.pid, 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH") fs.unlinkSync(this.lockFile);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    }
  }

  private commit(draft: T) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}`;
    let fd: number | undefined;
    try {
      fd = fs.openSync(temp, "wx", 0o600);
      fs.writeFileSync(fd, JSON.stringify(draft, null, 2), "utf8");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      for (let attempt = 0; ; attempt++) {
        try {
          fs.renameSync(temp, this.file);
          break;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (attempt >= 9 || !["EPERM", "EACCES", "EBUSY"].includes(code || "")) throw error;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        }
      }
    } catch (error) {
      if (fd !== undefined) fs.closeSync(fd);
      try { fs.unlinkSync(temp); } catch { /* temp may not exist */ }
      throw error;
    }
  }
}
