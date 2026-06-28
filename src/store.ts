import { createRequire } from "node:module";

export interface PersistentStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  del(key: string): Promise<void>;
  keys(pattern: string): Promise<string[]>;
}

class MemoryStore implements PersistentStore {
  private map = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    const v = this.map.get(key);
    return v !== undefined ? v : null;
  }

  async set(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }

  async del(key: string): Promise<void> {
    this.map.delete(key);
  }

  async keys(pattern: string): Promise<string[]> {
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\*/g, ".*");
    const regex = new RegExp("^" + escaped + "$");
    return [...this.map.keys()].filter((k) => regex.test(k));
  }
}

class RedisStore implements PersistentStore {
  private client: unknown;
  private prefix: string;

  constructor(url: string, prefix = "app:") {
    const require = createRequire(import.meta.url);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ioredis: any = require("ioredis");
    const Redis = ioredis.default ?? ioredis.Redis ?? ioredis;
    this.client = new Redis(url, { maxRetriesPerRequest: null, lazyConnect: false });
    this.prefix = prefix;
  }

  private k(key: string): string {
    return this.prefix + key;
  }

  async get(key: string): Promise<string | null> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (this.client as any).get(this.k(key));
  }

  async set(key: string, value: string): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (this.client as any).set(this.k(key), value);
  }

  async del(key: string): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (this.client as any).del(this.k(key));
  }

  async keys(pattern: string): Promise<string[]> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const raw: string[] = await (this.client as any).keys(this.prefix + pattern);
    return raw.map((k: string) => k.slice(this.prefix.length));
  }
}

let _store: PersistentStore | null = null;

export function getStore(): PersistentStore {
  if (_store) return _store;
  const redisUrl = process.env.REDIS_URL;
  if (redisUrl) {
    _store = new RedisStore(redisUrl);
  } else {
    console.warn(
      "[agntdev] REDIS_URL not set — using in-memory storage. Durable data WILL be lost on restart.",
    );
    _store = new MemoryStore();
  }
  return _store;
}

export function resetStore(): void {
  _store = null;
}