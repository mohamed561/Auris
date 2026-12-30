import crypto from 'node:crypto';

const attempts = new Map();
const hash = (value) => crypto.createHash('sha256').update(String(value)).digest();

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  const expected = process.env.APP_PASS_KEY;
  if (!expected) return res.status(503).json({ error: 'pass key is not configured' });

  const address = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'local').split(',')[0].trim();
  const now = Date.now(), prior = attempts.get(address);
  if (prior && now - prior.started < 10 * 60 * 1000 && prior.count >= 8) return res.status(429).json({ error: 'too many attempts' });

  let body;
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {}; }
  catch { return res.status(400).json({ error: 'bad request' }); }
  const supplied = String(body.passKey || '').slice(0, 256);
  const valid = crypto.timingSafeEqual(hash(supplied), hash(expected));
  if (valid) {
    attempts.delete(address);
    return res.status(200).json({ ok: true });
  }
  attempts.set(address, { started: prior && now - prior.started < 10 * 60 * 1000 ? prior.started : now, count: prior && now - prior.started < 10 * 60 * 1000 ? prior.count + 1 : 1 });
  return res.status(401).json({ error: 'unauthorized' });
}
