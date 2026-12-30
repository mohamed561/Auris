import { createClient } from 'redis';
import crypto from 'node:crypto';

const HASH = 'auris:progress';
const META = 'auris:meta';
const cover = (u) => (/^https:\/\/(covers\.openlibrary\.org|([a-z0-9-]+\.)*hardcover\.app|books\.google\.com|books\.googleusercontent\.com)\//.test(u) ? String(u).slice(0, 400) : '');

// A fresh, short-lived connection is used whenever the cached one is not ready, and nothing waits forever.
let client;
async function db() {
  if (client?.isReady) return client;
  try { await client?.disconnect(); } catch {}
  const redisUrl = process.env.SYNC_DATA_REDIS_URL || process.env.REDIS_URL;
  if (!redisUrl) throw new Error('Redis is not configured');
  const c = createClient({ url: redisUrl, disableOfflineQueue: true, socket: { connectTimeout: 3000, reconnectStrategy: false } });
  c.on('error', () => {});
  await c.connect();
  client = c;
  return c;
}
const within = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
// Accepts SYNC_KEY and any variable ending in _SYNC_KEY (for example VALAR_SYNC_KEY, TITUS_SYNC_KEY).
const keys = () => Object.entries(process.env).filter(([k, v]) => v && (k === 'SYNC_KEY' || k.endsWith('_SYNC_KEY'))).map(([, v]) => v);
const authorized = (given) => !!given && keys().some((k) => crypto.timingSafeEqual(sha(given), sha(k)));

async function run(req, res) {
  const r = await db();
  if (req.method === 'GET') {
    const [raw, mraw] = await Promise.all([r.hGetAll(HASH), r.hGetAll(META)]);
    const parse = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, JSON.parse(v)]));
    return res.status(200).json({ items: parse(raw), meta: parse(mraw) });
  }
  if (req.method === 'POST') {
    const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    if (b.kind === 'meta') {
      if (!/^[a-f0-9]{64}$/.test(b.id) || !Number.isFinite(b.metaAt)) return res.status(400).json({ error: 'bad body' });
      const o = await r.hGet(META, b.id);
      if (o && JSON.parse(o).metaAt >= b.metaAt) return res.status(200).json({ stale: true });
      await r.hSet(META, b.id, JSON.stringify({ title: String(b.title || '').slice(0, 200), author: String(b.author || '').slice(0, 200), coverUrl: cover(b.coverUrl), metaAt: b.metaAt }));
      return res.status(200).json({ ok: true });
    }
    const ok = /^[a-f0-9]{64}$/.test(b.id) && Number.isFinite(b.position) && b.position >= 0 && Number.isFinite(b.updatedAt);
    if (!ok) return res.status(400).json({ error: 'bad body' });
    const oldRaw = await r.hGet(HASH, b.id);
    const old = oldRaw ? JSON.parse(oldRaw) : null;
    if (old && old.updatedAt >= b.updatedAt) return res.status(200).json({ stale: true, item: old });
    const item = {
      id: b.id, part: Number.isInteger(b.part) && b.part >= 0 ? b.part : 0, device: String(b.device || '').slice(0, 60),
      position: b.position, duration: Number(b.duration) || 0, updatedAt: b.updatedAt, finished: !!b.finished,
      title: String(b.title || '').slice(0, 200), author: String(b.author || '').slice(0, 200),
    };
    await r.hSet(HASH, b.id, JSON.stringify(item));
    return res.status(200).json({ item });
  }
  return res.status(405).json({ error: 'method not allowed' });
}

export default async function handler(req, res) {
  if (!authorized(req.headers['x-sync-key'])) return res.status(401).json({ error: 'unauthorized' });
  try {
    await within(run(req, res), 6000);
  } catch (e) {
    console.error('progress api:', e?.message);
    try { await client?.disconnect(); } catch {}
    client = undefined;
    if (!res.headersSent) res.status(503).json({ error: 'database not reachable' });
  }
}
