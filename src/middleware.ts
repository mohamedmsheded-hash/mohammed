import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { canAccessPath, firstAccessiblePath } from "@/lib/auth/permissions";

const MW_CACHE_COOKIE = "erp_mw_ctx";
const MW_CACHE_TTL_MS = 60_000;

const knownAppRoutes = [
  "/",
  "/login",
  "/access-denied",
  "/activity",
  "/attendance",
  "/branches",
  "/customers",
  "/archive",
  "/delivery",
  "/excel",
  "/expenses",
  "/finance",
  "/inventory",
  "/products",
  "/purchases",
  "/quotes",
  "/reports",
  "/reservations",
  "/returns",
  "/sales",
  "/settings",
  "/suppliers",
  "/users",
];

function isKnownAppRoute(pathname: string): boolean {
  return knownAppRoutes.some((route) =>
    route === "/" ? pathname === "/" : pathname === route || pathname.startsWith(`${route}/`)
  );
}

interface CachedMiddlewareContext {
  fp: string;
  rc: string;
  p: Record<string, boolean>;
  a: boolean;
  exp: number;
}

function getSigningSecret(): string {
  return (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "erp-middleware-secret"
  );
}

async function hmacSha256Hex(secret: string, data: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function getAuthCookieFingerprint(request: NextRequest): Promise<string> {
  const authCookies = request.cookies
    .getAll()
    .filter((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => `${c.name}=${c.value}`)
    .join("&");

  if (!authCookies) return "";
  return hmacSha256Hex(getSigningSecret(), authCookies);
}

async function readCachedContext(
  request: NextRequest,
  fingerprint: string
): Promise<CachedMiddlewareContext | null> {
  if (!fingerprint) return null;
  const raw = request.cookies.get(MW_CACHE_COOKIE)?.value;
  if (!raw) return null;

  const dotIdx = raw.lastIndexOf(".");
  if (dotIdx <= 0) return null;

  const encodedPayload = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  const expectedSig = await hmacSha256Hex(getSigningSecret(), encodedPayload);
  if (sig !== expectedSig) return null;

  try {
    const parsed = JSON.parse(atob(encodedPayload)) as CachedMiddlewareContext;
    if (parsed.fp !== fingerprint || parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function signCachedContext(ctx: CachedMiddlewareContext): Promise<string> {
  const encodedPayload = btoa(JSON.stringify(ctx));
  const sig = await hmacSha256Hex(getSigningSecret(), encodedPayload);
  return `${encodedPayload}.${sig}`;
}

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });

  const pathname = request.nextUrl.pathname;
  if (!isKnownAppRoute(pathname)) {
    return response;
  }

  const isLoginPage = pathname === "/login";
  const isAccessDeniedPage = request.nextUrl.pathname === "/access-denied";

  const fingerprint = await getAuthCookieFingerprint(request);
  const cached = await readCachedContext(request, fingerprint);

  if (cached) {
    if (!cached.a) {
      if (!isAccessDeniedPage) {
        const deniedUrl = request.nextUrl.clone();
        deniedUrl.pathname = "/access-denied";
        deniedUrl.search = "";
        return NextResponse.redirect(deniedUrl);
      }
      return response;
    }

    if (isLoginPage) {
      const destination = request.nextUrl.clone();
      destination.pathname = firstAccessiblePath(cached.rc, cached.p);
      destination.search = "";
      return NextResponse.redirect(destination);
    }

    if (!isAccessDeniedPage && !canAccessPath(cached.rc, cached.p, request.nextUrl.pathname)) {
      const deniedUrl = request.nextUrl.clone();
      deniedUrl.pathname = "/access-denied";
      deniedUrl.search = "";
      return NextResponse.redirect(deniedUrl);
    }

    return response;
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options?: any }>) {
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  const {
    data: { user: fetchedUser },
    error: authError,
  } = await supabase.auth.getUser();

  let user = fetchedUser;
  if (!user && authError) {
    // Fallback to local session cookie if Edge network fetch to Supabase Auth fails
    const {
      data: { session },
    } = await supabase.auth.getSession();
    user = session?.user ?? null;
  }

  if (!user && !isLoginPage && !isAccessDeniedPage) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    const redirectResponse = NextResponse.redirect(loginUrl);
    redirectResponse.cookies.delete(MW_CACHE_COOKIE);
    return redirectResponse;
  }

  if (user) {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role_code,permissions_json,is_active")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError && !profile) {
      // Edge network error fetching profile: let the route proceed (Server Actions/pages still enforce auth)
      if (isLoginPage) {
        const destination = request.nextUrl.clone();
        destination.pathname = "/";
        destination.search = "";
        return NextResponse.redirect(destination);
      }
      return response;
    }

    const isActive = Boolean(profile?.is_active);
    const roleCode = profile?.role_code || "";
    const permissions = (profile?.permissions_json || {}) as Record<string, boolean>;

    if (fingerprint) {
      const signed = await signCachedContext({
        fp: fingerprint,
        rc: roleCode,
        p: permissions,
        a: isActive,
        exp: Date.now() + MW_CACHE_TTL_MS,
      });
      response.cookies.set(MW_CACHE_COOKIE, signed, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: Math.ceil(MW_CACHE_TTL_MS / 1000),
      });
    }

    if (!profile || !isActive) {
      if (!isAccessDeniedPage) {
        const deniedUrl = request.nextUrl.clone();
        deniedUrl.pathname = "/access-denied";
        deniedUrl.search = "";
        return NextResponse.redirect(deniedUrl);
      }
    } else if (isLoginPage) {
      const destination = request.nextUrl.clone();
      destination.pathname = firstAccessiblePath(roleCode, permissions);
      destination.search = "";
      return NextResponse.redirect(destination);
    } else if (!isAccessDeniedPage && !canAccessPath(roleCode, permissions, request.nextUrl.pathname)) {
      const deniedUrl = request.nextUrl.clone();
      deniedUrl.pathname = "/access-denied";
      deniedUrl.search = "";
      return NextResponse.redirect(deniedUrl);
    }
  } else if (request.cookies.has(MW_CACHE_COOKIE)) {
    response.cookies.delete(MW_CACHE_COOKIE);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|sw\\.js$|offline\\.html$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|json|webmanifest)$).*)"],
};
