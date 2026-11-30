import { StoreNotConfigured } from './store';

/** An error that is safe to show to the client. */
export class HttpError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

const SECURITY_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff'
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...SECURITY_HEADERS, ...headers } });
}

/** Wraps a handler: CSRF checks for writes, and converts thrown errors into JSON responses. */
export function handler(fn: (req: Request) => Promise<Response>): (req: Request) => Promise<Response> {
  return async (req: Request) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') assertSameOrigin(req);
      return await fn(req);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message, ...err.extra }, err.status);
      if (err instanceof StoreNotConfigured) return json({ error: err.message }, 503);
      console.error('API error', err instanceof Error ? err.message : err); // never log bodies or secrets
      return json({ error: 'Something went wrong. Please try again.' }, 500);
    }
  };
}

/**
 * CSRF defence: the app always sends `X-Requested-With: taskflow` (a custom header forces a CORS
 * preflight that we never approve) and, when the browser sends Origin, it must match our host.
 * Cookies are also SameSite=Lax.
 */
function assertSameOrigin(req: Request): void {
  if (req.headers.get('x-requested-with') !== 'taskflow') throw new HttpError(403, 'Forbidden');
  const origin = req.headers.get('origin');
  if (origin) {
    const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
    let originHost = '';
    try { originHost = new URL(origin).host; } catch { /* invalid */ }
    if (!host || originHost !== host) throw new HttpError(403, 'Forbidden');
  }
}

export async function readJson<T = Record<string, unknown>>(req: Request, maxBytes = 16_384): Promise<T> {
  const type = req.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) throw new HttpError(415, 'Expected JSON');
  const text = await readText(req, maxBytes);
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object') throw new Error();
    return value as T;
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

export async function readText(req: Request, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get('content-length') ?? 0);
  if (declared > maxBytes) throw new HttpError(413, 'Request is too large');
  const buf = await req.arrayBuffer();
  if (buf.byteLength > maxBytes) throw new HttpError(413, 'Request is too large');
  return new TextDecoder().decode(buf);
}

export function clientIp(req: Request): string {
  return (req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown').trim().slice(0, 64);
}

export function getCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export const SESSION_COOKIE = '__Host-tf_session';

/** HttpOnly so page scripts (and any XSS) can never read the session token. */
export function sessionCookie(token: string, maxAgeSeconds: number | null): string {
  const age = maxAgeSeconds === null ? '' : `; Max-Age=${maxAgeSeconds}`;
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax${age}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function methodNotAllowed(): Response {
  return json({ error: 'Method not allowed' }, 405);
}
