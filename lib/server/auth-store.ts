import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { getPgPool } from "./pg-pool.ts";

const { Pool } = pg;

export type PlatformRole = "USER" | "PLATFORM_ADMIN";
export type UserStatus = "ACTIVE" | "SUSPENDED";
export type ActorType = "PERSONAL" | "ORGANIZATION";

export interface AuthUserRecord {
  id: string;
  phone_raw: string;
  phone_normalized: string;
  password_hash: string;
  full_name: string;
  primary_email: string | null;
  platform_role: PlatformRole;
  status: UserStatus;
  created_at: string;
  updated_at: string;
}

export interface AuthSessionRecord {
  id: string;
  user_id: string;
  session_token_hash: string;
  active_actor_id: string | null;
  active_actor_type: ActorType | null;
  user_agent: string | null;
  ip_address: string | null;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
}

export interface PasswordResetTokenRecord {
  id: string;
  user_id: string;
  token_hash: string;
  issued_by_admin_id: string | null;
  verification_note: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export interface AuditLogRecord {
  id: string;
  actor_user_id: string | null;
  actor_scope_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  created_at: string;
}

export interface SellerProfileRecord {
  id: string;
  owner_user_id: string;
  actor_id: string;
  display_name: string;
  slug: string | null;
  phone: string | null;
  email: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuthStoreAdapter {
  findUserByPhone(phoneNormalized: string): Promise<AuthUserRecord | null>;
  findUserById(userId: string): Promise<AuthUserRecord | null>;
  createUser(user: AuthUserRecord, profile: SellerProfileRecord): Promise<void>;
  updateUserPassword(userId: string, passwordHash: string, updatedAt: string): Promise<void>;
  grantPlatformAdmin(userId: string, audit: AuditLogRecord): Promise<AuthUserRecord | null>;
  findSellerProfileByUserId(userId: string): Promise<SellerProfileRecord | null>;
  listMemberOrgIds(userId: string): Promise<string[]>;
  createSession(session: AuthSessionRecord): Promise<void>;
  findSessionByTokenHash(tokenHash: string): Promise<AuthSessionRecord | null>;
  revokeSession(tokenHash: string, revokedAt: string): Promise<void>;
  revokeAllUserSessions(userId: string, revokedAt: string): Promise<void>;
  createPasswordResetToken(token: PasswordResetTokenRecord): Promise<void>;
  findValidResetToken(userId: string, tokenHash: string, nowIso: string): Promise<PasswordResetTokenRecord | null>;
  markResetTokenUsed(tokenId: string, usedAt: string): Promise<void>;
  appendAuditLog(log: AuditLogRecord): Promise<void>;
}

export class MemoryAuthStore implements AuthStoreAdapter {
  public users = new Map<string, AuthUserRecord>();
  public sessions = new Map<string, AuthSessionRecord>();
  public resetTokens = new Map<string, PasswordResetTokenRecord>();
  public profiles = new Map<string, SellerProfileRecord>();
  public orgMemberships = new Map<string, Set<string>>();
  public auditLogs: AuditLogRecord[] = [];
  private persistPath: string | null;

  constructor(persistPath?: string | null) {
    this.persistPath = persistPath || null;
    if (this.persistPath && fs.existsSync(this.persistPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.persistPath, "utf8"));
        for (const u of raw.users || []) this.users.set(u.id, u);
        for (const s of raw.sessions || []) this.sessions.set(s.session_token_hash, s);
        for (const t of raw.resetTokens || []) this.resetTokens.set(t.id, t);
        for (const p of raw.profiles || []) this.profiles.set(p.owner_user_id, p);
        for (const [uid, orgs] of Object.entries(raw.orgMemberships || {})) {
          this.orgMemberships.set(uid, new Set(orgs as string[]));
        }
        this.auditLogs = raw.auditLogs || [];
      } catch {
        // Ignore corrupt dev auth file and start fresh in memory
      }
    }
  }

  private flush() {
    if (!this.persistPath) return;
    fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
    const payload = {
      users: [...this.users.values()],
      sessions: [...this.sessions.values()],
      resetTokens: [...this.resetTokens.values()],
      profiles: [...this.profiles.values()],
      orgMemberships: Object.fromEntries(
        [...this.orgMemberships.entries()].map(([k, v]) => [k, [...v]])
      ),
      auditLogs: this.auditLogs,
    };
    const tmp = `${this.persistPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tmp, this.persistPath);
  }

  async findUserByPhone(phoneNormalized: string): Promise<AuthUserRecord | null> {
    for (const u of this.users.values()) {
      if (u.phone_normalized === phoneNormalized) return u;
    }
    return null;
  }

  async findUserById(userId: string): Promise<AuthUserRecord | null> {
    return this.users.get(userId) || null;
  }

  async createUser(user: AuthUserRecord, profile: SellerProfileRecord): Promise<void> {
    for (const existing of this.users.values()) {
      if (existing.phone_normalized === user.phone_normalized) {
        const err = new Error("duplicate key value violates unique constraint phone_normalized");
        (err as Error & { code?: string }).code = "23505";
        throw err;
      }
    }
    this.users.set(user.id, user);
    this.profiles.set(user.id, profile);
    this.flush();
  }

  async updateUserPassword(userId: string, passwordHash: string, updatedAt: string): Promise<void> {
    const u = this.users.get(userId);
    if (!u) return;
    this.users.set(userId, { ...u, password_hash: passwordHash, updated_at: updatedAt });
    this.flush();
  }

  async grantPlatformAdmin(userId: string, audit: AuditLogRecord): Promise<AuthUserRecord | null> {
    const u = this.users.get(userId);
    if (!u) return null;
    const updated: AuthUserRecord = { ...u, platform_role: "PLATFORM_ADMIN", updated_at: audit.created_at };
    this.users.set(userId, updated);
    this.auditLogs.push(audit);
    this.flush();
    return updated;
  }

  async findSellerProfileByUserId(userId: string): Promise<SellerProfileRecord | null> {
    return this.profiles.get(userId) || null;
  }

  async listMemberOrgIds(userId: string): Promise<string[]> {
    return [...(this.orgMemberships.get(userId) || [])];
  }

  async createSession(session: AuthSessionRecord): Promise<void> {
    this.sessions.set(session.session_token_hash, session);
    this.flush();
  }

  async findSessionByTokenHash(tokenHash: string): Promise<AuthSessionRecord | null> {
    return this.sessions.get(tokenHash) || null;
  }

  async revokeSession(tokenHash: string, revokedAt: string): Promise<void> {
    const s = this.sessions.get(tokenHash);
    if (!s) return;
    this.sessions.set(tokenHash, { ...s, revoked_at: revokedAt });
    this.flush();
  }

  async revokeAllUserSessions(userId: string, revokedAt: string): Promise<void> {
    for (const [hash, s] of this.sessions.entries()) {
      if (s.user_id === userId && !s.revoked_at) {
        this.sessions.set(hash, { ...s, revoked_at: revokedAt });
      }
    }
    this.flush();
  }

  async createPasswordResetToken(token: PasswordResetTokenRecord): Promise<void> {
    this.resetTokens.set(token.id, token);
    this.flush();
  }

  async findValidResetToken(userId: string, tokenHash: string, nowIso: string): Promise<PasswordResetTokenRecord | null> {
    for (const t of this.resetTokens.values()) {
      if (t.user_id === userId && t.token_hash === tokenHash && !t.used_at && t.expires_at > nowIso) {
        return t;
      }
    }
    return null;
  }

  async markResetTokenUsed(tokenId: string, usedAt: string): Promise<void> {
    const t = this.resetTokens.get(tokenId);
    if (!t) return;
    this.resetTokens.set(tokenId, { ...t, used_at: usedAt });
    this.flush();
  }

  async appendAuditLog(log: AuditLogRecord): Promise<void> {
    this.auditLogs.push(log);
    this.flush();
  }
}

export class PostgresAuthStore implements AuthStoreAdapter {
  private pool: pg.Pool;

  constructor(databaseUrl: string) {
    if (databaseUrl === (process.env.DATABASE_URL || "").trim()) {
      this.pool = getPgPool();
      return;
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
      disableSsl = false;
    }
    this.pool = new Pool({
      connectionString: databaseUrl,
      ssl: disableSsl ? false : { rejectUnauthorized: false },
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 20_000,
      keepAlive: true,
    });
    this.pool.on("error", () => {});
  }

  async findUserByPhone(phoneNormalized: string): Promise<AuthUserRecord | null> {
    const res = await this.pool.query(
      `SELECT id, phone_raw, phone_normalized, password_hash, full_name, primary_email, platform_role, status,
              created_at::text, updated_at::text
       FROM users WHERE phone_normalized = $1 LIMIT 1`,
      [phoneNormalized]
    );
    return (res.rows[0] as AuthUserRecord | undefined) || null;
  }

  async findUserById(userId: string): Promise<AuthUserRecord | null> {
    const res = await this.pool.query(
      `SELECT id, phone_raw, phone_normalized, password_hash, full_name, primary_email, platform_role, status,
              created_at::text, updated_at::text
       FROM users WHERE id = $1 LIMIT 1`,
      [userId]
    );
    return (res.rows[0] as AuthUserRecord | undefined) || null;
  }

  async createUser(user: AuthUserRecord, profile: SellerProfileRecord): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO users (id, phone_raw, phone_normalized, password_hash, full_name, primary_email, platform_role, status, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          user.id,
          user.phone_raw,
          user.phone_normalized,
          user.password_hash,
          user.full_name,
          user.primary_email,
          user.platform_role,
          user.status,
          user.created_at,
          user.updated_at,
        ]
      );
      await client.query(
        `INSERT INTO seller_profiles (id, owner_user_id, actor_id, display_name, slug, phone, email, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          profile.id,
          profile.owner_user_id,
          profile.actor_id,
          profile.display_name,
          profile.slug,
          profile.phone,
          profile.email,
          profile.created_at,
          profile.updated_at,
        ]
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async updateUserPassword(userId: string, passwordHash: string, updatedAt: string): Promise<void> {
    await this.pool.query(
      `UPDATE users SET password_hash = $2, updated_at = $3 WHERE id = $1`,
      [userId, passwordHash, updatedAt]
    );
  }

  async grantPlatformAdmin(userId: string, audit: AuditLogRecord): Promise<AuthUserRecord | null> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const upd = await client.query(
        `UPDATE users SET platform_role = 'PLATFORM_ADMIN', updated_at = $2 WHERE id = $1
         RETURNING id, phone_raw, phone_normalized, password_hash, full_name, primary_email, platform_role, status, created_at::text, updated_at::text`,
        [userId, audit.created_at]
      );
      if (upd.rows.length === 0) {
        await client.query("ROLLBACK");
        return null;
      }
      await client.query(
        `INSERT INTO audit_logs (id, actor_user_id, actor_scope_id, action, target_type, target_id, reason, metadata, ip_address, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)`,
        [
          audit.id,
          audit.actor_user_id,
          audit.actor_scope_id,
          audit.action,
          audit.target_type,
          audit.target_id,
          audit.reason,
          JSON.stringify(audit.metadata || {}),
          audit.ip_address,
          audit.created_at,
        ]
      );
      await client.query("COMMIT");
      return upd.rows[0] as AuthUserRecord;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async findSellerProfileByUserId(userId: string): Promise<SellerProfileRecord | null> {
    const res = await this.pool.query(
      `SELECT id, owner_user_id, actor_id, display_name, slug, phone, email, created_at::text, updated_at::text
       FROM seller_profiles WHERE owner_user_id = $1 LIMIT 1`,
      [userId]
    );
    return (res.rows[0] as SellerProfileRecord | undefined) || null;
  }

  async listMemberOrgIds(userId: string): Promise<string[]> {
    const res = await this.pool.query(
      `SELECT organization_id FROM organization_members WHERE user_id = $1 AND status = 'ACTIVE'`,
      [userId]
    );
    const owned = await this.pool.query(
      `SELECT id FROM organizations WHERE owner_user_id = $1`,
      [userId]
    );
    const ids = new Set<string>();
    for (const r of res.rows) ids.add(String(r.organization_id));
    for (const r of owned.rows) ids.add(String(r.id));
    return [...ids];
  }

  async createSession(session: AuthSessionRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO auth_sessions (id, user_id, session_token_hash, active_actor_id, active_actor_type, user_agent, ip_address, expires_at, revoked_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        session.id,
        session.user_id,
        session.session_token_hash,
        session.active_actor_id,
        session.active_actor_type,
        session.user_agent,
        session.ip_address,
        session.expires_at,
        session.revoked_at,
        session.created_at,
      ]
    );
  }

  async findSessionByTokenHash(tokenHash: string): Promise<AuthSessionRecord | null> {
    const res = await this.pool.query(
      `SELECT id, user_id, session_token_hash, active_actor_id, active_actor_type, user_agent, ip_address,
              expires_at::text, revoked_at::text, created_at::text
       FROM auth_sessions WHERE session_token_hash = $1 LIMIT 1`,
      [tokenHash]
    );
    return (res.rows[0] as AuthSessionRecord | undefined) || null;
  }

  async revokeSession(tokenHash: string, revokedAt: string): Promise<void> {
    await this.pool.query(
      `UPDATE auth_sessions SET revoked_at = $2 WHERE session_token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash, revokedAt]
    );
  }

  async revokeAllUserSessions(userId: string, revokedAt: string): Promise<void> {
    await this.pool.query(
      `UPDATE auth_sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId, revokedAt]
    );
  }

  async createPasswordResetToken(token: PasswordResetTokenRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, issued_by_admin_id, verification_note, expires_at, used_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        token.id,
        token.user_id,
        token.token_hash,
        token.issued_by_admin_id,
        token.verification_note,
        token.expires_at,
        token.used_at,
        token.created_at,
      ]
    );
  }

  async findValidResetToken(userId: string, tokenHash: string, nowIso: string): Promise<PasswordResetTokenRecord | null> {
    const res = await this.pool.query(
      `SELECT id, user_id, token_hash, issued_by_admin_id, verification_note, expires_at::text, used_at::text, created_at::text
       FROM password_reset_tokens
       WHERE user_id = $1 AND token_hash = $2 AND used_at IS NULL AND expires_at > $3::timestamptz
       LIMIT 1`,
      [userId, tokenHash, nowIso]
    );
    return (res.rows[0] as PasswordResetTokenRecord | undefined) || null;
  }

  async markResetTokenUsed(tokenId: string, usedAt: string): Promise<void> {
    await this.pool.query(
      `UPDATE password_reset_tokens SET used_at = $2 WHERE id = $1 AND used_at IS NULL`,
      [tokenId, usedAt]
    );
  }

  async appendAuditLog(log: AuditLogRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO audit_logs (id, actor_user_id, actor_scope_id, action, target_type, target_id, reason, metadata, ip_address, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)`,
      [
        log.id,
        log.actor_user_id,
        log.actor_scope_id,
        log.action,
        log.target_type,
        log.target_id,
        log.reason,
        JSON.stringify(log.metadata || {}),
        log.ip_address,
        log.created_at,
      ]
    );
  }
}

let defaultStoreSingleton: AuthStoreAdapter | null = null;

export function getAuthStore(): AuthStoreAdapter {
  if (defaultStoreSingleton) return defaultStoreSingleton;
  const driver = (process.env.HINEX_STORAGE_DRIVER || "").trim().toLowerCase();
  const databaseUrl = (process.env.DATABASE_URL || "").trim();
  if (driver === "postgres" && databaseUrl) {
    defaultStoreSingleton = new PostgresAuthStore(databaseUrl);
    return defaultStoreSingleton;
  }
  const localAuthFile =
    (process.env.HINEX_AUTH_LOCAL_FILE || "").trim() ||
    (process.env.NODE_ENV === "test"
      ? null
      : path.join(process.cwd(), "data", "auth-local-store.json"));
  defaultStoreSingleton = new MemoryAuthStore(localAuthFile);
  return defaultStoreSingleton;
}
