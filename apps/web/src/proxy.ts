import { NextRequest, NextResponse } from "next/server";
import { neonAuth } from "@/lib/neon-auth-server";

const authMiddleware = neonAuth.middleware({ loginUrl: "/login" });

function isPublicPath(pathname: string): boolean {
  if (pathname === "/login") return true;
  if (pathname === "/api/auth" || pathname.startsWith("/api/auth/")) return true;
  if (pathname === "/api/cron" || pathname.startsWith("/api/cron/")) return true;
  if (pathname === "/api/telegram") return true;
  return false;
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const res = await authMiddleware(req);

  // For API routes, return 401 JSON instead of redirecting to /login
  if (pathname.startsWith("/api/") && res.status >= 300 && res.status < 400) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return res;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|logo.svg|logo.png).*)",
  ],
};
