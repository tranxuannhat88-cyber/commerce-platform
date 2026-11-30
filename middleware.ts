import { NextRequest, NextResponse } from "next/server.js";

const AUTH_COOKIE = "hinex_auth_session";
const LOCAL_SELLER_COOKIE = "hinex_local_seller";

export function isPublicPath(pathname: string): boolean {
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/icons") ||
    pathname.startsWith("/images") ||
    pathname === "/favicon.ico" ||
    pathname === "/manifest.json" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/sw.js" ||
    pathname === "/offline" ||
    /\.(?:png|jpg|jpeg|gif|webp|svg|ico|css|js|map|woff2?)$/i.test(pathname)
  ) {
    return true;
  }

  // Public auth & storefront pages
  if (
    pathname === "/login" ||
    pathname === "/register" ||
    pathname === "/lookup" ||
    pathname === "/pricing" ||
    pathname.startsWith("/s/") ||
    pathname.startsWith("/o/") ||
    pathname.startsWith("/seller/") ||
    pathname.startsWith("/review/") ||
    pathname.startsWith("/transaction/") ||
    pathname === "/verify" ||
    pathname.startsWith("/verify/")
  ) {
    return true;
  }

  // Dynamic storefront routes: /<store_slug>/o/..., /<store_slug>/order/...
  // Note: /<store_slug>/checkout now requires authentication (server cart per user)
  if (
    /^\/[^/]+\/o\/[^/]+/.test(pathname) ||
    /^\/[^/]+\/order\/[^/]+/.test(pathname)
  ) {
    return true;
  }

  // Legacy local QA bootstrap route (only when HINEX_LOCAL_MODE=1)
  if (pathname === "/local-qa" && process.env.HINEX_LOCAL_MODE === "1") {
    return true;
  }

  // Public API routes (including public storefront media assets)
  if (
    pathname === "/api/health" ||
    pathname === "/api/location/reverse" ||
    pathname.startsWith("/api/auth/") ||
    pathname.startsWith("/api/storefront/") ||
    pathname === "/api/orders/create" ||
    pathname === "/api/orders/lookup" ||
    pathname.startsWith("/api/media/public/") ||
    pathname.startsWith("/api/public/") ||
    pathname.startsWith("/api/local/") ||
    pathname.startsWith("/api/og/")
  ) {
    return true;
  }

  return false;
}

export function isOrderTokenProtectedApiPath(pathname: string): boolean {
  return (
    /^\/api\/orders\/[^/]+\/public\/?$/.test(pathname) ||
    /^\/api\/orders\/[^/]+\/payment-qr\/?$/.test(pathname)
  );
}

export function classifyRoute(pathname: string): "PUBLIC" | "ORDER_TOKEN" | "PROTECTED" {
  if (isPublicPath(pathname)) return "PUBLIC";
  if (isOrderTokenProtectedApiPath(pathname)) return "ORDER_TOKEN";
  return "PROTECTED";
}

function getInternalLoopbackUrl(pathname: string): string {
  const port = (process.env.PORT || "3000").trim() || "3000";
  return `http://127.0.0.1:${port}${pathname}`;
}

async function fetchSelfApi(req: NextRequest, pathname: string): Promise<Response | null> {
  const headers = { cookie: req.headers.get("cookie") || "" };
  try {
    return await fetch(getInternalLoopbackUrl(pathname), {
      method: "GET",
      headers,
      cache: "no-store",
    });
  } catch {
    try {
      return await fetch(new URL(pathname, req.url), {
        method: "GET",
        headers,
        cache: "no-store",
      });
    } catch {
      return null;
    }
  }
}

async function defaultVerifyAuthSession(req: NextRequest): Promise<boolean> {
  const res = await fetchSelfApi(req, "/api/auth/me");
  return Boolean(res && res.ok);
}

async function defaultVerifyLocalSession(req: NextRequest): Promise<boolean> {
  if (process.env.HINEX_LOCAL_MODE !== "1") return false;
  const raw = req.cookies.get(LOCAL_SELLER_COOKIE)?.value;
  if (!raw) return false;
  try {
    const res = await fetchSelfApi(req, "/api/local/session");
    if (!res || !res.ok) return false;
    const data = (await res.json()) as { seller_active?: boolean; ok?: boolean };
    return Boolean(data.seller_active);
  } catch {
    return false;
  }
}

export interface MiddlewareDeps {
  verifyAuthSession?: (req: NextRequest) => Promise<boolean>;
  verifyLocalSession?: (req: NextRequest) => Promise<boolean>;
}

export async function runMiddleware(
  req: NextRequest,
  deps: MiddlewareDeps = {}
): Promise<NextResponse> {
  const { pathname, search } = req.nextUrl;
  const routeClass = classifyRoute(pathname);

  // (a) Public pages/APIs, (b) Order-token APIs, and public GET /api/reviews pass through
  if (
    routeClass === "PUBLIC" ||
    routeClass === "ORDER_TOKEN" ||
    (req.method.toUpperCase() === "GET" && pathname === "/api/reviews")
  ) {
    return NextResponse.next();
  }

  // (c) Protected admin/dashboard routes & APIs: NEVER trust mere cookie presence
  const hasAuthCookie = Boolean(req.cookies.get(AUTH_COOKIE)?.value);
  const hasLocalCookie =
    process.env.HINEX_LOCAL_MODE === "1" &&
    Boolean(req.cookies.get(LOCAL_SELLER_COOKIE)?.value);

  let isAuthenticated = false;
  if (hasAuthCookie) {
    const verifyAuth = deps.verifyAuthSession || defaultVerifyAuthSession;
    isAuthenticated = await verifyAuth(req);
  } else if (hasLocalCookie) {
    const verifyLocal = deps.verifyLocalSession || defaultVerifyLocalSession;
    isAuthenticated = await verifyLocal(req);
  }

  if (isAuthenticated) {
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { success: false, code: "UNAUTHORIZED", error: "Vui lòng đăng nhập để tiếp tục." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  const loginUrl = req.nextUrl.clone();
  loginUrl.pathname = "/login";
  const nextTarget = `${pathname}${search || ""}`;
  if (nextTarget && nextTarget !== "/") {
    loginUrl.searchParams.set("next", nextTarget);
  }
  return NextResponse.redirect(loginUrl);
}

export async function middleware(req: NextRequest): Promise<NextResponse> {
  return runMiddleware(req);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
