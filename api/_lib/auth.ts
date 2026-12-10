import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { HttpError, SESSION_COOKIE, clientIp, getCookie } from './http';
import { store } from './store';

// ---------- Types ----------

export interface Preferences {
  theme: 'dark' | 'auto';
  notifications: { email: boolean; push: boolean; reminders: boolean };
  defaultView: 'all' | 'today' | 'week' | 'overdue';
  defaultPriority: 'low' | 'medium' | 'high';
  voiceLanguage: string;
  voiceEngine: 'whisper' | 'browser';
}

export interface ServerUser {
  id: string;
  email: string;
  username: string;
  firstName: string;
  lastName: string;
  avatar: string;
  createdAt: string;
  lastLoginAt: string;
  preferences: Preferences;
  isDemo?: boolean;
  pw: { hash: string; salt: string; N: number; r: number; p: number };
}

export type PublicUser = Omit<ServerUser, 'pw'>;

// ---------- Constants ----------

const SESSION_TTL = 12 * 3600;            // browser session
const REMEMBER_TTL = 30 * 24 * 3600;      // "remember me"
export const DEMO_TTL = 24 * 3600;        // demo accounts delete themselves
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, keyLen: 32 };
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;
const USERNAME_RE = /^[\p{L}\p{N}_.-]{3,30}$/u;
const VOICE_LANG_RE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const COMMON = new Set(['password', 'password1', 'password123', '123456', '12345678', '123456789', 'qwerty',
  'qwerty123', 'letmein', 'welcome', 'admin', 'admin123', 'iloveyou', 'abc123', 'passw0rd', 'p@ssw0rd']);

// ---------- Keys ----------

export const keys = {
  user: (id: string) => `user:${id}`,
  email: (email: string) => `email:${email}`,
  session: (hash: string) => `sess:${hash}`,
  userSessions: (id: string) => `usess:${id}`,
  tasks: (id: string) => `tasks:${id}`,
  notes: (id: string) => `notes:${id}`,
  source: (userId: string, sourceId: string) => `src:${userId}:${sourceId}`,
  userSources: (id: string) => `srcs:${id}`
};

// ---------- Passwords ----------

function scrypt(password: string, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize('NFKC'), salt, SCRYPT.keyLen, { N, r, p, maxmem: 128 * N * r * 2 }, (err, key) =>
      err ? reject(err) : resolve(key)));
}

export async function hashPassword(password: string): Promise<ServerUser['pw']> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p);
  return { hash: key.toString('base64url'), salt: salt.toString('base64url'), N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p };
}

export async function verifyPassword(password: string, pw: ServerUser['pw']): Promise<boolean> {
  const key = await scrypt(password, Buffer.from(pw.salt, 'base64url'), pw.N, pw.r, pw.p);
  const expected = Buffer.from(pw.hash, 'base64url');
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Used for unknown emails so the response time does not reveal whether an account exists. */
let dummyPw: Promise<ServerUser['pw']> | null = null;
export async function burnTime(password: string): Promise<void> {
  dummyPw ??= hashPassword(randomUUID());
  await verifyPassword(password, await dummyPw);
}

export function passwordProblems(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < 10) return 'Password must be at least 10 characters.';
  if (password.length > 128) return 'Password must be at most 128 characters.';
  if (COMMON.has(password.toLowerCase())) return 'This password is too common.';
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter(re => re.test(password)).length;
  if (classes < 3) return 'Use upper and lower case letters, a number and a symbol.';
  return null;
}

// ---------- Input hygiene ----------

export function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g, '')
    .trim()
    .slice(0, max);
}

export function normalizeEmail(value: unknown): string {
  // Phones often auto-capitalise or add a trailing space: normalise so "Me@x.com " logs in as me@x.com.
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function validEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_RE.test(email);
}

export function validUsername(username: string): boolean {
  return USERNAME_RE.test(username);
}

export function defaultPreferences(): Preferences {
  return {
    theme: 'dark',
    notifications: { email: true, push: false, reminders: true },
    defaultView: 'all',
    defaultPriority: 'medium',
    voiceLanguage: 'en-IN',
    voiceEngine: 'whisper'
  };
}

export function sanitizePreferences(input: unknown, base: Preferences): Preferences {
  const p = (input && typeof input === 'object' ? input : {}) as Record<string, any>;
  const n = (p['notifications'] && typeof p['notifications'] === 'object' ? p['notifications'] : {}) as Record<string, unknown>;
  const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
  return {
    theme: pick(p['theme'], ['dark', 'auto'] as const, base.theme),
    notifications: {
      email: typeof n['email'] === 'boolean' ? n['email'] : base.notifications.email,
      push: typeof n['push'] === 'boolean' ? n['push'] : base.notifications.push,
      reminders: typeof n['reminders'] === 'boolean' ? n['reminders'] : base.notifications.reminders
    },
    defaultView: pick(p['defaultView'], ['all', 'today', 'week', 'overdue'] as const, base.defaultView),
    defaultPriority: pick(p['defaultPriority'], ['low', 'medium', 'high'] as const, base.defaultPriority),
    voiceLanguage: typeof p['voiceLanguage'] === 'string' && VOICE_LANG_RE.test(p['voiceLanguage']) ? p['voiceLanguage'] : base.voiceLanguage,
    voiceEngine: pick(p['voiceEngine'], ['whisper', 'browser'] as const, base.voiceEngine)
  };
}

const AVATAR_COLORS = ['#0d7480', '#2f855a', '#b7791f', '#c05621', '#2b6cb0', '#9b2c2c', '#285e61'];

export function buildAvatar(first: string, last: string): string {
  const initials = `${first.charAt(0)}${last.charAt(0)}`.replace(/[^\p{L}\p{N}]/gu, '').toUpperCase() || '?';
  const color = AVATAR_COLORS[(first.length + last.length) % AVATAR_COLORS.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect width="40" height="40" fill="${color}"/><text x="20" y="25" font-family="Arial" font-size="16" fill="white" text-anchor="middle">${initials}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function isSafeAvatar(src: unknown): src is string {
  return typeof src === 'string' && src.length < 2048 && src.startsWith('data:image/svg+xml,');
}

export function toPublic(user: ServerUser): PublicUser {
  const { pw, ...rest } = user;
  return rest;
}

// ---------- Users ----------

export async function loadUser(id: string): Promise<ServerUser | null> {
  const raw = await store().get(keys.user(id));
  return raw ? (JSON.parse(raw) as ServerUser) : null;
}

export async function saveUser(user: ServerUser): Promise<void> {
  const ttl = user.isDemo ? Math.max(1, await store().ttl(keys.user(user.id))) : undefined;
  await store().set(keys.user(user.id), JSON.stringify(user), ttl && ttl > 0 ? ttl : undefined);
}

export function newUserId(): string {
  return randomUUID();
}

// ---------- Sessions ----------

export async function createSession(user: ServerUser, remember: boolean): Promise<{ token: string; maxAge: number | null }> {
  const token = randomBytes(32).toString('base64url');
  const hash = sha256(token);
  const ttl = user.isDemo ? DEMO_TTL : remember ? REMEMBER_TTL : SESSION_TTL;
  await store().set(keys.session(hash), user.id, ttl);
  await store().sadd(keys.userSessions(user.id), hash);
  // A browser-session cookie when not remembered: it disappears when the browser closes.
  return { token, maxAge: remember ? ttl : null };
}

export async function revokeAllSessions(userId: string, except?: string): Promise<void> {
  const hashes = await store().smembers(keys.userSessions(userId));
  const drop = hashes.filter(h => h !== except);
  await store().del(...drop.map(keys.session));
  for (const h of drop) await store().srem(keys.userSessions(userId), h);
}

export async function currentSession(req: Request): Promise<{ user: ServerUser; hash: string } | null> {
  const token = getCookie(req, SESSION_COOKIE);
  if (!token || token.length > 100) return null;
  const hash = sha256(token);
  const userId = await store().get(keys.session(hash));
  if (!userId) return null;
  const user = await loadUser(userId);
  return user ? { user, hash } : null;
}

export async function requireUser(req: Request): Promise<{ user: ServerUser; hash: string }> {
  const s = await currentSession(req);
  if (!s) throw new HttpError(401, 'Please sign in.');
  return s;
}

export async function endSession(req: Request): Promise<void> {
  const s = await currentSession(req);
  if (!s) return;
  await store().del(keys.session(s.hash));
  await store().srem(keys.userSessions(s.user.id), s.hash);
}

// ---------- Rate limiting ----------

/** Fixed-window limiter: at most `limit` hits per `windowSeconds` for this key. */
export async function rateLimit(name: string, id: string, limit: number, windowSeconds: number): Promise<void> {
  const key = `rl:${name}:${sha256(id).slice(0, 32)}`;
  const n = await store().incr(key, windowSeconds);
  if (n > limit) {
    const wait = Math.max(1, await store().ttl(key));
    throw new HttpError(429, `Too many attempts. Try again in ${formatWait(wait)}.`, { retryAfter: wait });
  }
}

export async function ipLimit(req: Request, name: string, limit: number, windowSeconds: number): Promise<void> {
  await rateLimit(name, clientIp(req), limit, windowSeconds);
}

/** Per-account lockout with exponential back-off after repeated wrong passwords. */
export async function checkLockout(email: string): Promise<void> {
  const wait = await store().ttl(`lock:${sha256(email)}`);
  if (wait > 0) throw new HttpError(429, `Too many failed attempts. Try again in ${formatWait(wait)}.`, { retryAfter: wait });
}

export async function recordLoginFailure(email: string): Promise<void> {
  const fails = await store().incr(`lf:${sha256(email)}`, 24 * 3600);
  if (fails >= 5) {
    const seconds = Math.min(30 * 2 ** (fails - 5), 15 * 60);
    await store().set(`lock:${sha256(email)}`, '1', seconds);
  }
}

export async function clearLoginFailures(email: string): Promise<void> {
  await store().del(`lf:${sha256(email)}`, `lock:${sha256(email)}`);
}

function formatWait(seconds: number): string {
  return seconds < 90 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`;
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}
