import { Injectable } from '@nestjs/common';
import { createHmac, randomUUID, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  HotpathRedis,
  hotpathInteger,
} from '../../../common/hotpath/hotpath-redis';
import { ServiceUnavailableException } from '../../../exceptions';
import type { Ranking } from './contracts';
export function busy(): never {
  throw new ServiceUnavailableException(
    'Recuperação indisponível',
    'TK_SEARCH_BUSY',
  );
}
@Injectable()
export class SearchCache {
  private readonly secret = process.env.TK_SEARCH_KEY || randomBytes(32);
  readonly metrics = {
    hit: 0,
    miss: 0,
    negative: 0,
    coalesced: 0,
    redisMs: 0,
    fallback: 0,
    rejected: 0,
    invalidations: 0,
    encoderMs: 0,
    encoderFailures: 0,
    rankMs: 0,
    hydrateMs: 0,
    totalMs: 0,
    requests: 0,
  };
  private readonly pending = new Map<string, Promise<Ranking>>();
  private fallback = 0;
  private generation = '';
  constructor(private readonly redis: HotpathRedis) {}
  get enabled() {
    return (
      process.env.ORBIT_TOOLKIT_SEARCH_CACHE === 'true' &&
      !!process.env.TK_SEARCH_KEY &&
      process.env.TK_SEARCH_KEY.length >= 32
    );
  }
  get degraded() {
    return this.enabled && !this.redis.available;
  }
  hash(value: unknown) {
    return createHmac('sha256', this.secret)
      .update(JSON.stringify(value))
      .digest('hex');
  }
  observe(generation: string) {
    if (this.generation && this.generation !== generation)
      this.metrics.invalidations++;
    this.generation = generation;
  }
  private async command<T>(...args: string[]) {
    const start = performance.now();
    try {
      return await this.redis.command<T>(args);
    } finally {
      this.metrics.redisMs += performance.now() - start;
    }
  }
  private async read<T>(key: string) {
    const raw = await this.command<string | null>('GET', key);
    if (!raw || raw.length > 32768) return;
    try {
      const { value, mac } = JSON.parse(raw) as { value: T; mac: string };
      if (mac === this.hash([key, value])) return value;
    } catch {
      return;
    }
  }
  private async put(key: string, value: unknown, ttl: number) {
    const body = JSON.stringify({ value, mac: this.hash([key, value]) });
    if (Buffer.byteLength(body) <= 32768)
      await this.command(
        'SET',
        key,
        body,
        'EX',
        String(Math.max(1, Math.floor(ttl * (0.85 + Math.random() * 0.3)))),
      );
  }
  async embedding(key: string, load: () => Promise<number[]>) {
    if (!this.enabled) return load();
    const k = 'orbit:tk:v1:embedding:' + key;
    const hit = await this.read<number[]>(k);
    if (hit) return hit;
    const value = await load();
    await this.put(k, value, hotpathInteger('TK_QUERY_VECTOR_TTL', 900, 1800));
    return value;
  }
  async invalidate(key: string) {
    this.metrics.invalidations++;
    if (this.enabled) await this.command('DEL', 'orbit:tk:v1:rank:' + key);
  }
  async get(hash: string, load: () => Promise<Ranking>) {
    const pending = this.pending.get(hash);
    if (pending) {
      this.metrics.coalesced++;
      return pending;
    }
    if (this.pending.size >= 32) busy();
    const task = this.fetch(hash, load);
    this.pending.set(hash, task);
    try {
      return await task;
    } finally {
      this.pending.delete(hash);
    }
  }
  private async fetch(hash: string, load: () => Promise<Ranking>) {
    const key = 'orbit:tk:v1:rank:' + hash,
      lock = key + ':lease',
      token = randomUUID();
    let lease: string | null | undefined;
    if (this.enabled) {
      const cached = await this.read<Ranking>(key);
      if (cached) {
        this.metrics.hit++;
        if (!cached.hits.length) this.metrics.negative++;
        return cached;
      }
      this.metrics.miss++;
      lease = await this.command<string | null>(
        'SET',
        lock,
        token,
        'NX',
        'PX',
        '2000',
      );
      if (lease === null) {
        await delay(25);
        const second = await this.read<Ranking>(key);
        if (second) return second;
        busy();
      }
    }
    const offline = this.degraded;
    if (offline && this.fallback >= 2) {
      this.metrics.rejected++;
      busy();
    }
    if (offline) {
      this.fallback++;
      this.metrics.fallback++;
    }
    try {
      const value = await load();
      if (lease && !value.degraded)
        await this.put(
          key,
          value,
          !value.hits.length
            ? hotpathInteger('TK_NEGATIVE_TTL', 15, 30)
            : value.hits[0]?.channels.includes('exact')
              ? hotpathInteger('TK_RESOLUTION_TTL', 600, 3600)
              : hotpathInteger('TK_SEARCH_TTL', 120, 600),
        );
      return value;
    } finally {
      if (offline) this.fallback--;
      if (lease)
        await this.command(
          'EVAL',
          "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) end return 0",
          '1',
          lock,
          token,
        );
    }
  }
}
