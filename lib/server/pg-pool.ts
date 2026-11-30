import pg from "pg";

const { Pool } = pg;

let pgPoolSingleton: pg.Pool | null = null;

export function getStorageDriver(): "json" | "postgres" {
  const raw = (process.env.HINEX_STORAGE_DRIVER || "").trim().toLowerCase();
  return raw === "postgres" ? "postgres" : "json";
}

export function isPostgresDriverEnabled(): boolean {
  return getStorageDriver() === "postgres";
}

export function getPgPool(): pg.Pool {
  if (pgPoolSingleton) return pgPoolSingleton;

  const databaseUrl = (process.env.DATABASE_URL || "").trim();
  if (!databaseUrl) {
    throw new Error("POSTGRES_NOT_CONFIGURED");
  }

  let disableSsl = false;
  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname;
    const sslMode = (parsed.searchParams.get("sslmode") || "").trim().toLowerCase();
    const isLocalOrInternal =
      host === "127.0.0.1" || host === "localhost" || host === "::1" || !host.includes(".");
    disableSsl = isLocalOrInternal || sslMode === "disable";
  } catch {
    throw new Error("INVALID_DATABASE_URL");
  }

  pgPoolSingleton = new Pool({
    connectionString: databaseUrl,
    ssl: disableSsl ? false : { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 15_000,
    connectionTimeoutMillis: 20_000,
    keepAlive: true,
  });
  pgPoolSingleton.on("error", () => {
    // Prevent unhandled pool idle client error from crashing process
  });

  return pgPoolSingleton;
}
