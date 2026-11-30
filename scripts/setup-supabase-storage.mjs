import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadDotEnvLocal(rootDir) {
  const envPath = path.join(rootDir, ".env.local");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

async function ensureBucket(supabase, existingNames, spec) {
  if (existingNames.has(spec.name)) {
    console.log(`SKIP (bucket exists): ${spec.name} (public=${spec.public})`);
    return;
  }
  const { error } = await supabase.storage.createBucket(spec.name, {
    public: spec.public,
    fileSizeLimit: spec.fileSizeLimit,
  });
  if (error) {
    throw new Error(`Failed to create bucket ${spec.name}: ${error.message}`);
  }
  console.log(`CREATED bucket: ${spec.name} (public=${spec.public})`);
}

async function main() {
  const rootDir = process.cwd();
  loadDotEnvLocal(rootDir);

  const supabaseUrl = (process.env.SUPABASE_URL || "").trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

  if (!supabaseUrl || !serviceRoleKey) {
    console.error(
      "ERROR: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required. Refusing to run."
    );
    process.exit(1);
  }

  const privateBucket =
    (process.env.SUPABASE_STORAGE_PRIVATE_BUCKET || "").trim() ||
    "hinex-private";
  const publicBucket =
    (process.env.SUPABASE_STORAGE_PUBLIC_BUCKET || "").trim() ||
    "hinex-public";

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: buckets, error: listErr } = await supabase.storage.listBuckets();
  if (listErr) {
    throw new Error(`Failed to list buckets: ${listErr.message}`);
  }

  const existingNames = new Set((buckets || []).map((b) => b.name));

  await ensureBucket(supabase, existingNames, {
    name: privateBucket,
    public: false,
    fileSizeLimit: 10 * 1024 * 1024,
  });

  await ensureBucket(supabase, existingNames, {
    name: publicBucket,
    public: true,
    fileSizeLimit: 10 * 1024 * 1024,
  });

  console.log("Supabase Storage setup complete.");
}

main().catch((err) => {
  console.error(
    "Storage setup failed:",
    err instanceof Error ? err.message : err
  );
  process.exit(1);
});
