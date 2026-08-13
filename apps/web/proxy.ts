import { NextResponse, type NextRequest } from 'next/server';

/**
 * Cookie-presence check only. Real authorisation is Nest's job (§21) — this must
 * never decode or verify the JWT, or the rules start living in two places.
 *
 * Next 16 renamed `middleware.ts` to `proxy.ts`; the runtime is nodejs and cannot
 * be configured.
 */
const PUBLIC_PATHS = ['/login', '/api'];

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) return NextResponse.next();

  if (!req.cookies.has('access_token')) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|webp)$).*)'],
};
