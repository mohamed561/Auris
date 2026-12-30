const maxBytes = 5 * 1024 * 1024;
const allowedHost = (host) => host === 'covers.openlibrary.org' || host === 'books.google.com' || host === 'books.googleusercontent.com' || host.endsWith('.googleusercontent.com') || host === 'hardcover.app' || host.endsWith('.hardcover.app');

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
  if (req.method !== 'GET') return res.status(405).end();
  let url;
  try { url = new URL(String(req.query.url || '')); } catch { return res.status(400).end(); }
  if (url.protocol !== 'https:' || !allowedHost(url.hostname)) return res.status(400).end();

  try {
    let response;
    for (let hop = 0; hop <= 3; hop++) {
      response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
      if (response.status < 300 || response.status >= 400) break;
      const location = response.headers.get('location');
      if (!location || hop === 3) return res.status(502).end();
      url = new URL(location, url);
      if (url.protocol !== 'https:' || !allowedHost(url.hostname)) return res.status(400).end();
    }
    if (!response.ok) return res.status(502).end();
    const type = String(response.headers.get('content-type') || '').split(';')[0].toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'].includes(type)) return res.status(415).end();
    const length = Number(response.headers.get('content-length') || 0);
    if (length > maxBytes) return res.status(413).end();
    const reader = response.body?.getReader();
    if (!reader) return res.status(502).end();
    const chunks = []; let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel(); return res.status(413).end(); }
      chunks.push(Buffer.from(value));
    }
    const data = Buffer.concat(chunks, total);
    res.setHeader('Content-Type', type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', data.length);
    return res.status(200).send(data);
  } catch { return res.status(502).end(); }
}
