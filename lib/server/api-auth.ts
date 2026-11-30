import {
  assertActorAccess,
  AuthError,
  getAuthenticatedSession,
  readAuthSessionToken,
  verifyWriteOrigin,
  type PublicUserView,
} from "./auth-service.ts";
import { getAuthStore, type AuthStoreAdapter } from "./auth-store.ts";
import { authorizeLocalRequest, type LocalRole } from "./local-auth.ts";

export type ApiActorResult =
  | {
      ok: true;
      actor_id: string;
      role: LocalRole;
      scope_id: string;
      user: PublicUserView | null;
      authMode: "session" | "local_qa";
    }
  | {
      ok: false;
      status: 401 | 403;
      error: string;
    };

/**
 * Authorizes an API request using real server session (`hinex_auth_session`)
 * with `assertActorAccess` ownership verification. Falls back to `authorizeLocalRequest`
 * only in local QA compatibility mode (`HINEX_LOCAL_MODE === "1"` in dev/test).
 */
export async function authorizeApiActor(
  request: Request,
  requiredRole: LocalRole,
  targetActorId?: string | null,
  authStore: AuthStoreAdapter = getAuthStore()
): Promise<ApiActorResult> {
  const token = readAuthSessionToken(request);
  if (token) {
    try {
      const safeRead = ["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase());
      if (!safeRead) {
        verifyWriteOrigin(request);
      }
      const auth = await getAuthenticatedSession(token, authStore);
      if (!auth) {
        return { ok: false, status: 401, error: "SESSION_EXPIRED" };
      }
      const resolvedActorId =
        (targetActorId && targetActorId.trim()) ||
        auth.session.active_actor_id ||
        auth.user.personal_actor_id;

      await assertActorAccess(auth.user, resolvedActorId, authStore);

      return {
        ok: true,
        actor_id: resolvedActorId,
        role: requiredRole,
        scope_id: `user:${auth.user.id}:actor:${resolvedActorId}`,
        user: auth.user,
        authMode: "session",
      };
    } catch (err) {
      if (err instanceof AuthError) {
        return {
          ok: false,
          status: err.status === 403 ? 403 : 401,
          error: err.code,
        };
      }
      return { ok: false, status: 401, error: "UNAUTHORIZED" };
    }
  }

  // Local QA compatibility mode (only in development/test when HINEX_LOCAL_MODE=1)
  if (
    (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test") &&
    process.env.HINEX_LOCAL_MODE === "1"
  ) {
    const local = authorizeLocalRequest(request, requiredRole);
    if (!local.ok) {
      return { ok: false, status: local.status, error: local.error };
    }
    if (targetActorId && targetActorId !== local.actor_id) {
      return { ok: false, status: 403, error: "FORBIDDEN_ACTOR_ACCESS" };
    }
    return {
      ok: true,
      actor_id: local.actor_id,
      role: local.role,
      scope_id: local.scope_id,
      user: null,
      authMode: "local_qa",
    };
  }

  return { ok: false, status: 401, error: "UNAUTHORIZED" };
}
