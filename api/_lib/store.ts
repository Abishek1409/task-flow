/**
 * Tiny key-value store used by the API.
 *
 * Production: Upstash Redis over its REST API. Connecting "Upstash for Redis" from the Vercel
 * Marketplace injects KV_REST_API_URL / KV_REST_API_TOKEN (older setups: UPSTASH_REDIS_REST_*).
 * Local tests: an in-memory store when TASKFLOW_STORE=memory.
 */
export interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  /** SET only if the key does not exist. Returns true when it was set. */
  setNx(key: string, value: string, ttlSeconds?: number): Promise<boolean>;
  del(...keys: string[]): Promise<void>;
  incr(key: string, ttlSeconds: number): Promise<number>;
  ttl(key: string): Promise<number>;
  expire(key: string, ttlSeconds: number): Promise<void>;
  sadd(key: string, member: string): Promise<void>;
  srem(key: string, member: string): Promise<void>;
  smembers(key: string): Promise<string[]>;
}

class RedisRestStore implements Store {
  constructor(private url: string, private token: string) {}

  private async cmd<T>(...args: (string | number)[]): Promise<T> {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args.map(String))
    });
    const data = (await res.json()) as { result?: T; error?: string };
    if (!res.ok || data.error) throw new Error(`Store error: ${data.error ?? res.status}`);
    return data.result as T;
  }

  get(key: string) { return this.cmd<string | null>('GET', key); }
  async set(key: string, value: string, ttl?: number) {
    await (ttl ? this.cmd('SET', key, value, 'EX', ttl) : this.cmd('SET', key, value));
  }
  async setNx(key: string, value: string, ttl?: number) {
    const r = await (ttl ? this.cmd<string | null>('SET', key, value, 'NX', 'EX', ttl) : this.cmd<string | null>('SET', key, value, 'NX'));
    return r === 'OK';
  }
  async del(...keys: string[]) { if (keys.length) await this.cmd('DEL', ...keys); }
  async incr(key: string, ttl: number) {
    const n = await this.cmd<number>('INCR', key);
    if (n === 1) await this.cmd('EXPIRE', key, ttl);
    return n;
  }
  ttl(key: string) { return this.cmd<number>('TTL', key); }
  async expire(key: string, ttl: number) { await this.cmd('EXPIRE', key, ttl); }
  async sadd(key: string, member: string) { await this.cmd('SADD', key, member); }
  async srem(key: string, member: string) { await this.cmd('SREM', key, member); }
  smembers(key: string) { return this.cmd<string[]>('SMEMBERS', key); }
}

class MemoryStore implements Store {
  private data = new Map<string, { value: string | Set<string>; expires: number }>();

  private live(key: string) {
    const e = this.data.get(key);
    if (e && e.expires && e.expires < Date.now()) {
      this.data.delete(key);
      return undefined;
    }
    return e;
  }
  private exp(ttl?: number) { return ttl ? Date.now() + ttl * 1000 : 0; }

  async get(key: string) { const e = this.live(key); return typeof e?.value === 'string' ? e.value : null; }
  async set(key: string, value: string, ttl?: number) { this.data.set(key, { value, expires: this.exp(ttl) }); }
  async setNx(key: string, value: string, ttl?: number) {
    if (this.live(key)) return false;
    await this.set(key, value, ttl);
    return true;
  }
  async del(...keys: string[]) { keys.forEach(k => this.data.delete(k)); }
  async incr(key: string, ttl: number) {
    const e = this.live(key);
    const n = (e ? Number(e.value) : 0) + 1;
    this.data.set(key, { value: String(n), expires: e?.expires || this.exp(ttl) });
    return n;
  }
  async ttl(key: string) { const e = this.live(key); return !e ? -2 : e.expires ? Math.ceil((e.expires - Date.now()) / 1000) : -1; }
  async expire(key: string, ttl: number) { const e = this.live(key); if (e) e.expires = this.exp(ttl); }
  async sadd(key: string, m: string) {
    const e = this.live(key);
    if (e && e.value instanceof Set) e.value.add(m);
    else this.data.set(key, { value: new Set([m]), expires: 0 });
  }
  async srem(key: string, m: string) { const e = this.live(key); if (e && e.value instanceof Set) e.value.delete(m); }
  async smembers(key: string) { const e = this.live(key); return e && e.value instanceof Set ? [...e.value] : []; }
}

let instance: Store | null = null;

export function store(): Store {
  if (instance) return instance;
  const env = process.env;
  if (env['TASKFLOW_STORE'] === 'memory') {
    // One shared instance per process, even when each function is bundled separately (local tests).
    const g = globalThis as { __taskflowMemoryStore?: Store };
    return (instance = g.__taskflowMemoryStore ??= new MemoryStore());
  }
  const url = env['KV_REST_API_URL'] ?? env['UPSTASH_REDIS_REST_URL'];
  const token = env['KV_REST_API_TOKEN'] ?? env['UPSTASH_REDIS_REST_TOKEN'];
  if (!url || !token) {
    throw new StoreNotConfigured();
  }
  return (instance = new RedisRestStore(url, token));
}

export class StoreNotConfigured extends Error {
  constructor() {
    super('Database is not connected. In Vercel, open Storage → Connect "Upstash for Redis" to this project, then redeploy.');
  }
}
