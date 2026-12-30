import { useEffect, useMemo, useRef, useState } from 'react';
import { getAll, getBook, putBook, getHandle, putHandle, device, fmt, mime, cleanName, hashText, fingerprint, readMeta, searchBooks, pickFiles, openHandle, copyLocal, readLocal, wantCopy, removeBook, removeLocal, pull, pullAll, pushMeta, push, toItem, verifyPassKey } from './lib.js';
import SpaceArt from './SpaceArt.jsx';

const useCover = (b) => {
  const u = useMemo(() => (b.cover instanceof Blob ? URL.createObjectURL(b.cover) : ''), [b.cover]);
  return b.coverUrl || u;
};
const cleanCh = (a) => (Array.isArray(a) ? a : []).map((c) => ({ title: String(c?.title ?? ''), start: Number(c?.start) || 0 }));
const cancelled = (e) => e?.name === 'AbortError' || e?.message === 'none';
const WAVEFORM = Array.from({ length: 72 }, (_, i) => Math.round(20 + 80 * (0.5 + 0.5 * Math.sin(i * 0.83) * Math.sin(i * 0.17))));

function coverMainColor(src) {
  return new Promise((resolve) => {
    if (!src) return resolve('');
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 40, canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const scale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
        const width = img.naturalWidth * scale, height = img.naturalHeight * scale;
        ctx.save(); ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); ctx.clip();
        ctx.drawImage(img, (size - width) / 2, (size - height) / 2, width, height); ctx.restore();
        const pixels = ctx.getImageData(0, 0, size, size).data, buckets = new Map();
        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], max = Math.max(r, g, b), min = Math.min(r, g, b);
          const saturation = max ? (max - min) / max : 0, light = (r * .2126 + g * .7152 + b * .0722);
          if (pixels[i + 3] < 160 || saturation < .2 || light < 28 || light > 246) continue;
          const key = `${r >> 5}:${g >> 5}:${b >> 5}`, item = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0, score: 0 };
          item.r += r; item.g += g; item.b += b; item.n++; item.score += .5 + saturation;
          buckets.set(key, item);
        }
        const best = [...buckets.values()].sort((a, b) => b.score - a.score)[0];
        if (!best) return resolve('');
        resolve(`rgb(${Math.round(best.r / best.n)}, ${Math.round(best.g / best.n)}, ${Math.round(best.b / best.n)})`);
      } catch { resolve(''); }
    };
    img.onerror = () => resolve('');
    try {
      const url = new URL(src, location.href);
      img.src = url.origin === location.origin || url.protocol !== 'https:' ? src : `/api/cover-image?url=${encodeURIComponent(url.href)}`;
    } catch { img.src = src; }
  });
}

function croppedProfileImage(img, zoom, offset, stageSize) {
  const output = 512, scale = Math.max(stageSize / img.naturalWidth, stageSize / img.naturalHeight) * zoom * (output / stageSize);
  const width = img.naturalWidth * scale, height = img.naturalHeight * scale;
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = output;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101014'; ctx.fillRect(0, 0, output, output);
  ctx.beginPath(); ctx.arc(output / 2, output / 2, output / 2, 0, Math.PI * 2); ctx.clip();
  ctx.drawImage(img, (output - width) / 2 + offset.x * output / stageSize, (output - height) / 2 + offset.y * output / stageSize, width, height);
  return canvas.toDataURL('image/jpeg', .86);
}

export default function App() {
  const [books, setBooks] = useState([]);
  const [cur, setCur] = useState(null);
  const [edit, setEdit] = useState(null);
  const [setup, setSetup] = useState(!device());
  const [order, setOrder] = useState(null);
  const [msg, setMsg] = useState('');
  const [menu, setMenu] = useState(null);
  const [auto, setAuto] = useState(false);
  const [full, setFull] = useState(true);
  const [profile, setProfile] = useState(false), [remote, setRemote] = useState([]), [q, setQ] = useState('');
  const [avatar, setAvatar] = useState(() => localStorage.getItem('profileAvatar') || '');
  const [screen, setScreen] = useState('home');
  const [libraryFilter, setLibraryFilter] = useState('all');
  const [sortOpen, setSortOpen] = useState(false);
  const sortMenuRef = useRef(null);
  const [sort, setSort] = useState(localStorage.getItem('sort') || 'played');
  const [hidden, setHidden] = useState(JSON.parse(localStorage.getItem('hidden') || '[]'));
  const [libraryReady, setLibraryReady] = useState(false);
  const widgetQueue = useRef([]);
  const SORTS = { played: 'Last played', added: 'Date added', az: 'A to Z' };
  const chooseSort = (value) => { setSort(value); localStorage.setItem('sort', value); setSortOpen(false); };
  const hide = (id) => { const h = [...hidden, id]; setHidden(h); localStorage.setItem('hidden', JSON.stringify(h)); setMenu(null); };
  const [naming, setNaming] = useState(null);
  const [inst, setInst] = useState(null);
  useEffect(() => { const h = (e) => { e.preventDefault(); setInst(e); }; addEventListener('beforeinstallprompt', h); return () => removeEventListener('beforeinstallprompt', h); }, []);

  const refresh = async () => { setBooks((await getAll()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || b.addedAt - a.addedAt)); setLibraryReady(true); };
  const flush = async () => {
    for (const b of await getAll()) if (b.dirty) push(toItem(b)).then(async () => putBook({ ...(await getBook(b.id)), dirty: false })).catch(() => {});
  };
  // Titles, authors and covers follow the book to every device; the newest edit wins.
  const syncMeta = async () => {
    try {
      const { meta } = await pullAll();
      let changed = false;
      for (const b of await getAll()) {
        const m = meta[b.id], t = b.metaAt || b.addedAt || 0;
        if (m && m.metaAt > t) { await putBook({ ...b, title: m.title, author: m.author, coverUrl: m.coverUrl, metaAt: m.metaAt }); changed = true; }
        else if (t > (m?.metaAt || 0)) pushMeta({ ...b, metaAt: t }).catch(() => {});
      }
      const ids = new Set((await getAll()).map((b) => b.id));
      setRemote(Object.entries(meta).filter(([id]) => !ids.has(id)).map(([id, m]) => ({ id, title: String(m.title || ''), author: String(m.author || ''), coverUrl: String(m.coverUrl || ''), remote: true })));
      if (changed) refresh();
    } catch {}
  };
  useEffect(() => {
    refresh(); flush(); syncMeta();
    const vis = () => document.visibilityState === 'visible' && syncMeta();
    addEventListener('online', flush); document.addEventListener('visibilitychange', vis);
    return () => { removeEventListener('online', flush); document.removeEventListener('visibilitychange', vis); };
  }, []);

  useEffect(() => {
    if (!sortOpen) return;
    const close = (event) => { if (!sortMenuRef.current?.contains(event.target)) setSortOpen(false); };
    const key = (event) => { if (event.key === 'Escape') setSortOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', key); };
  }, [sortOpen]);

  async function saveProgress(id, p, keepalive) {
    const cur0 = await getBook(id);
    if (!cur0) return;
    const nb = { ...cur0, ...p, updatedAt: Date.now(), dirty: true };
    await putBook(nb);
    refresh();
    try { await push(toItem(nb), keepalive); await putBook({ ...nb, dirty: false }); } catch {}
  }
  // Keep each device at its own play position until the listener asks to sync from another device.
  async function start(b, files, widgetAction = '') {
    setCur({ book: b, files, n: Date.now(), widgetAction });
    setFull(true);
  }
  async function resolve(b, items) {
    const fps = await Promise.all(items.map((i) => fingerprint(i.file)));
    const files = [];
    for (let i = 0; i < b.parts.length; i++) {
      const j = fps.indexOf(b.parts[i].fp);
      if (j < 0) return null;
      files.push(items[j].file);
      if (items[j].handle) await putHandle(`${b.id}:${i}`, items[j].handle);
    }
    return files;
  }
  async function keepCopies(b, files) {
    if (!wantCopy()) return;
    try {
      navigator.storage.persist?.();
      for (let i = 0; i < files.length; i++) {
        const k = `${b.id}_${i}`;
        if (await readLocal(k)) continue;
        await copyLocal(files[i], k, (p) => setMsg(`Saving a copy on this device, part ${i + 1} of ${files.length}: ${Math.round(p * 100)}%`));
      }
      setMsg('');
    } catch { setMsg('Could not save a copy on this device. You may need to pick the file again next time.'); }
  }
  async function open(b, force, widgetAction = '') {
    if (!force && cur?.book.id === b.id) return setFull(true);
    try {
      let files = [];
      for (let i = 0; i < b.parts.length; i++) {
        let f = await readLocal(`${b.id}_${i}`);
        if (!f) { const h = await getHandle(`${b.id}:${i}`); f = h ? await openHandle(h) : null; }
        if (!f) { files = null; break; }
        files.push(f);
      }
      if (!files) {
        files = await resolve(b, await pickFiles());
        if (!files) return setMsg(`Select all ${b.parts.length} file(s) of "${b.title}".`);
        await keepCopies(b, files);
      }
      await start(b, files, widgetAction);
    } catch (e) { if (!cancelled(e)) setMsg('Could not open the file.'); }
  }
  useEffect(() => {
    const handle = (action) => {
      if (action === 'open') { setProfile(false); setFull(true); return; }
      if (!libraryReady) { widgetQueue.current.push(action); return; }
      if (cur) {
        window.dispatchEvent(new CustomEvent('auris-widget-player-action', { detail: action }));
        return;
      }
      const id = window.AurisWidget?.lastBookId?.();
      const book = books.find((b) => b.id === id);
      if (book) open(book, false, action);
      else setMsg('Open an audiobook once before using the widget controls.');
    };
    window.AurisNativeWidgetCommand = handle;
    const pending = window.AurisPendingWidgetActions || [];
    window.AurisPendingWidgetActions = [];
    pending.forEach(handle);
    if (libraryReady && widgetQueue.current.length) {
      const queued = widgetQueue.current.splice(0);
      queued.forEach(handle);
    }
    return () => { if (window.AurisNativeWidgetCommand === handle) delete window.AurisNativeWidgetCommand; };
  }, [books, cur, libraryReady]);
  async function add() {
    try {
      const items = (await pickFiles()).sort((x, y) => x.file.name.localeCompare(y.file.name, undefined, { numeric: true }));
      if (items.length > 1) setOrder(items); else await finishAdd(items);
    } catch (e) { if (!cancelled(e)) setMsg('Could not read that file.'); }
  }
  async function createBook(items, fps, id, m, title) {
    const rm = (await pullAll().catch(() => ({ meta: {} }))).meta[id];
    let author = rm?.author ?? m.author, coverUrl = rm?.coverUrl || '';
    if (!rm) {
      try { const [h] = await searchBooks(`${title} ${m.author || ''}`.trim()); if (h) { author = author || h.author; coverUrl = h.coverUrl; } } catch {}
    }
    const b = { id, title: rm?.title || title, author, cover: m.cover, chapters: cleanCh(m.chapters), coverUrl, metaAt: rm?.metaAt || Date.now(), parts: items.map((it, i) => ({ name: it.file.name, fp: fps[i] })), part: 0, position: 0, updatedAt: 0, addedAt: Date.now() };
    await putBook(b);
    if (!rm) pushMeta(b).catch(() => {});
    return b;
  }
  async function begin(b, items) {
    const files = await resolve(b, items);
    await keepCopies(b, files);
    await refresh();
    if (cur) return setMsg(`Added "${b.title}" to your library.`);
    await start(b, files);
  }
  async function finishAdd(items) {
    setOrder(null);
    try {
      const fps = await Promise.all(items.map((i) => fingerprint(i.file)));
      const id = await hashText(fps.join('|'));
      let b = await getBook(id);
      if (!b) {
        const m = await readMeta(items[0].file);
        const rm = (await pullAll().catch(() => ({ meta: {} }))).meta[id];
        if (!rm && !m.title) return setNaming({ items, fps, id, m, guess: cleanName(items[0].file.name) });
        b = await createBook(items, fps, id, m, m.title);
      }
      await begin(b, items);
    } catch { setMsg('Could not add that audiobook.'); }
  }

  const cmp = { played: (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || b.addedAt - a.addedAt, added: (a, b) => (b.addedAt || 0) - (a.addedAt || 0), az: (a, b) => String(a.title).localeCompare(String(b.title)) }[sort];
  const match = (b) => `${b.title} ${b.author || ''}`.toLowerCase().includes(q.toLowerCase());
  const matching = books.filter(match);
  const inProgress = matching.filter((b) => !b.finished && ((b.updatedAt || 0) > 0 || (b.position || 0) > 0));
  const notStarted = matching.filter((b) => !b.finished && !(b.updatedAt || b.position));
  const finished = matching.filter((b) => b.finished);
  const filterRows = [
    { id: 'all', label: 'All', count: matching.length },
    { id: 'in-progress', label: 'In progress', count: inProgress.length },
    { id: 'not-started', label: 'Not started', count: notStarted.length },
    { id: 'finished', label: 'Finished', count: finished.length },
  ];
  const visibleBooks = [...({ all: matching, 'in-progress': inProgress, 'not-started': notStarted, finished })[libraryFilter]].sort(cmp);
  const ghosts = remote.filter((r) => !hidden.includes(r.id) && !books.some((b) => b.id === r.id) && match(r));
  const visibleGhosts = libraryFilter === 'all' ? ghosts : [];
  const hasListeningHistory = books.some((b) => (b.updatedAt || 0) > 0);
  const recentLocal = [...books].sort((a, b) => Math.max(b.updatedAt || 0, b.addedAt || 0) - Math.max(a.updatedAt || 0, a.addedAt || 0));
  const recentBooks = [...recentLocal, ...ghosts].slice(0, 8);
  const topbar = <header className="app-header"><h1 className="word"><span className="brand-spark">✦</span>AURIS</h1><button className="header-action add-top" onClick={add} aria-label="Add audiobook"><span aria-hidden="true">＋</span><b>Add</b></button>{inst && <button className="header-action install-action" onClick={() => { inst.prompt(); setInst(null); }}>Install</button>}<button className="profile-toggle" onClick={() => setProfile(true)} aria-label={device() || 'Open profile'}>{avatar ? <img src={avatar} alt="" /> : <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M7 19c.8-3 2.5-4.5 5-4.5s4.2 1.5 5 4.5M12 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/></svg>}</button></header>;
  return (
    <div className="app">
      {cur && <Player key={cur.book.id + '-' + cur.n} {...cur} mini={!full} onSave={(p, k) => saveProgress(cur.book.id, p, k)} onBack={() => { setFull(false); refresh(); }} onExpand={() => setFull(true)} onClose={() => { setCur(null); refresh(); }} />}
      {(!cur || !full) && (
        <>
          {screen === 'home' ? (
            <main className="home-screen app-screen">
              {topbar}
              {msg && <p className="note" onClick={() => setMsg('')}>{msg}</p>}
              {!!recentBooks.length ? <>
                <div className="section-heading shelf-heading"><h2>{hasListeningHistory ? 'Recently listened' : 'Recently added'}</h2><button onClick={() => setScreen('library')}>See all <span aria-hidden="true">›</span></button></div>
                <div className="home-shelf">{recentBooks.map((b) => <RecentBookCard key={b.id} b={b} onOpen={() => { if (b.remote) { setMsg(`Select the file(s) for "${b.title}" to link it on this device.`); add(); } else open(b); }} onMenu={setMenu} />)}</div>
              </> : <section className="home-empty"><SpaceArt scene="astronaut" /><div><span className="eyebrow">YOUR LIBRARY</span><h2>No audiobooks yet</h2><p>Add an audiobook from this device to get started.</p><button className="empty-add" onClick={add}><span aria-hidden="true">＋</span>Add audiobook</button></div></section>}
            </main>
          ) : (
            <main className="lib app-screen">
              {topbar}
              {msg && <p className="note" onClick={() => setMsg('')}>{msg}</p>}
              <div className="page-heading"><h2>Your Collection</h2><p>{books.length + ghosts.length} {books.length + ghosts.length === 1 ? 'audiobook' : 'audiobooks'}</p></div>
              <div className="bar2"><label className="search-wrap"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></svg><input className="search" placeholder="Search titles or authors" aria-label="Search library" value={q} onChange={(e) => setQ(e.target.value)} /></label><div className="sort-wrap" ref={sortMenuRef}><button className={`sort-icon${sortOpen ? ' open' : ''}`} onClick={() => setSortOpen((v) => !v)} aria-label="Sort and group audiobooks" aria-expanded={sortOpen}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10m-7 6h4"/><circle cx="8" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="11" cy="18" r="2"/></svg></button>{sortOpen && <div className="sort-menu" role="dialog" aria-label="Sort and group audiobooks"><section><h3>Sort by</h3>{Object.entries(SORTS).map(([id, label]) => <button key={id} className="sort-option" aria-pressed={sort === id} onClick={() => chooseSort(id)}>{label}{sort === id && <span aria-hidden="true">✓</span>}</button>)}</section><section><h3>Group by</h3>{filterRows.map((f) => <button key={f.id} className="sort-option" aria-pressed={libraryFilter === f.id} onClick={() => { setLibraryFilter(f.id); setSortOpen(false); }}>{f.label}<small>{f.count}</small>{libraryFilter === f.id && <span aria-hidden="true">✓</span>}</button>)}</section></div>}</div></div>
              {!books.length && !ghosts.length ? <section className="empty-state library-empty"><SpaceArt scene="astronaut" /><div className="empty-copy"><span className="eyebrow">YOUR COLLECTION</span><h3>No audiobooks yet</h3><p>Add an audiobook from this device. Choose several files to make one title with multiple parts.</p><button className="empty-add" onClick={add}><span aria-hidden="true">＋</span>Choose audiobook files</button></div></section> : !visibleBooks.length && !visibleGhosts.length ? <div className="quiet-empty"><span aria-hidden="true">✦</span><div><b>{q ? 'No audiobooks found.' : `No ${filterRows.find((f) => f.id === libraryFilter)?.label.toLowerCase()} audiobooks yet.`}</b><small>{q ? 'Try a different title or author.' : 'Choose another group to see more.'}</small></div>{(q || libraryFilter !== 'all') && <button className="ghost" onClick={() => { setQ(''); setLibraryFilter('all'); }}>Show all</button>}</div> : null}
              <div className="grid">{visibleBooks.map((b) => <Card key={b.id} b={b} onOpen={() => open(b)} onMenu={setMenu} />)}{visibleGhosts.map((b) => <Card key={b.id} b={b} onOpen={() => { setMsg(`Select the file(s) for "${b.title}" to link it on this device.`); add(); }} onMenu={setMenu} />)}</div>
            </main>
          )}
          <BottomNav active={profile ? 'profile' : screen} onHome={() => { setProfile(false); setScreen('home'); }} onLibrary={() => { setProfile(false); setScreen('library'); }} onProfile={() => setProfile(true)} />
        </>
      )}
      {menu && (
        <div className="modal" onClick={() => setMenu(null)}><div className="sheet" onClick={(e) => e.stopPropagation()}>
          <h3>{menu.title}</h3>
          {menu.remote ? <button className="opt danger" onClick={() => hide(menu.id)}>Remove from this list</button> : (<>
          <button className="opt" onClick={() => { setAuto(false); setEdit(menu); setMenu(null); }}>Edit details</button>
          <button className="opt" onClick={() => { setAuto(true); setEdit(menu); setMenu(null); }}>Change cover</button>
          <button className="opt danger" onClick={async () => { if (confirm('Remove this book from this device? Your listening position stays synced.')) { await removeBook(menu); if (cur?.book.id === menu.id) setCur(null); setMenu(null); refresh(); } }}>Remove from this device</button>
          </>)}
        </div></div>
      )}
      {naming && <Naming n={naming} onCancel={() => setNaming(null)} onDone={async (t) => { const n = naming; setNaming(null); try { await begin(await createBook(n.items, n.fps, n.id, n.m, t), n.items); } catch { setMsg('Could not add that audiobook.'); } }} />}
      {order && <Order items={order} onCancel={() => setOrder(null)} onDone={finishAdd} />}
      {edit && <Edit b={edit} auto={auto} onClose={async () => { setEdit(null); await refresh(); const f = cur && await getBook(cur.book.id); if (f) setCur((c) => c && { ...c, book: { ...c.book, title: f.title, author: f.author, coverUrl: f.coverUrl } }); }} />}
      {setup && <Setup onClose={() => { setSetup(false); syncMeta(); }} />}
      {profile && <Profile books={books} refresh={refresh} avatar={avatar} onAvatarChange={setAvatar}
        onClose={() => setProfile(false)}
        onListen={async (b) => { await putBook({ ...b, finished: false, position: 0, part: 0 }); setProfile(false); open(await getBook(b.id)); }}
        onMark={async (b, m) => {
          if (cur?.book.id === b.id) { setCur(null); await new Promise((r) => setTimeout(r, 300)); }
          await putBook({ ...(await getBook(b.id)), part: m.part, position: m.t + 10, finished: false });
          setProfile(false); open(await getBook(b.id), true);
        }} />}
    </div>
  );
}

function BookArtwork({ src, title, author, tight, record = false, spinning = false }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  const fallback = !src || failed;
  return <div className={`book-cover${tight ? ' tight' : ''}${record ? ' record-disc' : ''}${record && spinning ? ' spinning' : ''}${fallback ? ' fallback' : ''}`}>
    <img src={fallback ? '/art/nebula-orbit.webp' : src} alt={fallback ? '' : `${title || 'Audiobook'} cover`} onError={(e) => { if (fallback) e.currentTarget.style.display = 'none'; else setFailed(true); }} />
    {fallback && !tight && <div className="cover-fallback-copy"><span>AURIS · AUDIOBOOK</span><b>{title || 'Your next story'}</b>{author && <small>{author}</small>}</div>}
    {record && <span className="record-sheen" aria-hidden="true" />}
  </div>;
}

function RecentBookCard({ b, onOpen, onMenu }) {
  const cover = useCover(b);
  const [coverFailed, setCoverFailed] = useState(false);
  useEffect(() => setCoverFailed(false), [cover]);
  const duration = Number(b.duration) || 0;
  const position = Number(b.position) || 0;
  const progress = b.finished ? 100 : duration ? Math.max(0, Math.min(100, Math.round(position / duration * 100))) : 0;
  return <article className="recent-book-card">
    <button className="recent-book-cover" onClick={onOpen} aria-label={`Open ${b.title}`}>
      {cover && !coverFailed ? <img src={cover} alt="" onError={() => setCoverFailed(true)} /> : <BookArtwork src="" title={b.title} author={b.author} />}
    </button>
    <button className="recent-book-progress" onClick={onOpen} aria-label={`Open ${b.title}; ${b.remote ? 'available on another device' : `${progress}% listened`}`}>
      <b className="recent-book-title">{b.title}</b>
      <span className="recent-book-author">{b.author || (b.remote ? 'On another device' : 'Audiobook')}</span>
      <span className="recent-progress-track"><i style={{ width: `${progress}%` }} /></span>
      <small>{b.remote ? 'Synced' : `${progress}% listened`}</small>
    </button>
    <button className="dots recent-book-menu" aria-label={`Options for ${b.title}`} onClick={() => onMenu(b)}><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg></button>
  </article>;
}

function Card({ b, onOpen, onMenu }) {
  const c = useCover(b), timer = useRef(0), fired = useRef(false);
  const [coverFailed, setCoverFailed] = useState(false);
  useEffect(() => setCoverFailed(false), [c]);
  const n = b.parts?.length || 1;
  const stop = () => clearTimeout(timer.current);
  const info = b.remote ? 'On another device' : b.finished ? 'Finished' : !b.updatedAt ? (n > 1 ? `${n} parts` : 'New') : n > 1 ? `Part ${(b.part || 0) + 1} of ${n}` : `${fmt((b.duration || 0) - b.position)} left`;
  return (
    <div className={b.remote ? 'card ghost' : 'card'} onPointerDown={() => { fired.current = false; timer.current = setTimeout(() => { fired.current = true; onMenu(b); }, 550); }} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onContextMenu={(e) => { e.preventDefault(); fired.current = true; onMenu(b); }} onClick={() => { if (!fired.current) onOpen(); }}>
      <div className="cover-frame">{c && !coverFailed ? <img src={c} alt="" onError={() => setCoverFailed(true)} /> : <div className="cover-fallback"><span>✦</span><b>{(b.title || '?')[0]}</b><i>AURIS AUDIOBOOK</i></div>}<span className="cover-state">{b.finished ? 'Finished' : b.remote ? 'Synced' : ''}</span></div>
      <button className="dots" aria-label={`Options for ${b.title}`} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onMenu(b); }}><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg></button>
      <b>{b.title}</b><small>{b.author || info}</small>{b.author && <small>{info}</small>}
    </div>
  );
}

function BottomNav({ active, onHome, onLibrary, onProfile }) {
  const items = [
    { id: 'home', label: 'Home', onClick: onHome, icon: <><path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9M9 20v-6h6v6"/></> },
    { id: 'library', label: 'Library', onClick: onLibrary, icon: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21z"/><path d="M4 5.5v13A2.5 2.5 0 0 1 6.5 16H20"/><path d="M8 7h8M8 10h7"/></> },
    { id: 'profile', label: 'Profile', onClick: onProfile, icon: <><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></> },
  ];
  return <nav className="bottom-nav" aria-label="Main navigation">{items.map((item) => <button key={item.id} className={active === item.id ? 'nav-item active' : 'nav-item'} aria-current={active === item.id ? 'page' : undefined} onClick={item.onClick}><svg viewBox="0 0 24 24" aria-hidden="true">{item.icon}</svg><span>{item.label}</span></button>)}</nav>;
}

function Player({ book, files, mini, widgetAction = '', onSave, onBack, onExpand, onClose }) {
  const a = useRef(), urlRef = useRef(''), partRef = useRef(0), startAt = useRef(0), started = useRef(false);
  const cover = useCover(book);
  const [coverAccent, setCoverAccent] = useState('');
  const [t, setT] = useState(0), [dur, setDur] = useState(0), [playing, setPlaying] = useState(false), [rate, setRate] = useState(1), [badge, setBadge] = useState(''), [part, setPart] = useState(0);
  const [syncing, setSyncing] = useState(false), [syncNotice, setSyncNotice] = useState('');
  const [progressScope, setProgressScope] = useState('title');
  const tap = useRef({ n: 0, dir: 0, timer: 0 });
  const [sheet, setSheet] = useState(null), [sleep, setSleep] = useState(null), [boosted, setBoosted] = useState(false);
  const [chs, setChs] = useState(cleanCh(book.chapters)), [marks, setMarks] = useState(book.marks || []), [note, setNote] = useState('');
  const sleepRef = useRef(null), ac = useRef(null), gain = useRef(null);
  sleepRef.current = sleep;
  const [fs, setFs] = useState(false);
  useEffect(() => {
    let active = true;
    coverMainColor(cover).then((color) => { if (active) setCoverAccent(color); });
    return () => { active = false; };
  }, [cover]);
  const playerStyle = coverAccent ? { '--cover-accent': coverAccent } : undefined;
  const enterFs = () => { setFs(true); document.documentElement.requestFullscreen?.().catch(() => {}); };
  const leaveFs = () => { setFs(false); if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); };
  useEffect(() => { const f = () => { if (!document.fullscreenElement) setFs(false); }; document.addEventListener('fullscreenchange', f); return () => document.removeEventListener('fullscreenchange', f); }, []);
  const sec = (c) => (c.start > dur * 2 ? c.start / 1000 : c.start);
  const chapterRows = files.length === 1 ? cleanCh(chs).sort((a, b) => sec(a) - sec(b)) : [];
  let chapterIndex = -1;
  chapterRows.forEach((c, i) => { if (sec(c) <= t + 0.5) chapterIndex = i; });
  const chap = chapterIndex >= 0 ? chapterRows[chapterIndex] : null;
  const chapterEnd = chap ? (chapterRows[chapterIndex + 1] ? sec(chapterRows[chapterIndex + 1]) : dur) : 0;
  const progressStart = progressScope === 'chapter' && chap ? sec(chap) : 0;
  const progressDuration = progressScope === 'chapter' && chap ? Math.max(1, chapterEnd - progressStart) : Math.max(1, dur);
  const progressPosition = Math.min(progressDuration, Math.max(0, t - progressStart));
  const patchBook = async (p) => { const c = await getBook(book.id); if (c) await putBook({ ...c, ...p }); };
  const addMark = async () => { const m = [...marks, { id: Date.now(), part: partRef.current, t: a.current.currentTime, note: note.trim(), at: Date.now() }]; setMarks(m); setNote(''); await patchBook({ marks: m }); };
  const delMark = async (id) => { const m = marks.filter((x) => x.id !== id); setMarks(m); await patchBook({ marks: m }); };
  const jump = (p, at) => { if (p === partRef.current) seek(at); else load(p, at, playing); setSheet(null); };
  // Boost: a gain of 1.25 behind a limiter, so loud passages do not distort.
  const boost = () => {
    if (!ac.current) {
      const c = new AudioContext(), src = c.createMediaElementSource(a.current), comp = c.createDynamicsCompressor(), g = c.createGain();
      comp.threshold.value = -6; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = 0.003; comp.release.value = 0.25;
      src.connect(comp); comp.connect(g); g.connect(c.destination); ac.current = c; gain.current = g;
    }
    ac.current.resume(); gain.current.gain.value = boosted ? 1 : 1.25; setBoosted(!boosted);
  };
  useEffect(() => {
    if (!sleep || sleep.end === 'part' || sleep.end === 'chapter') return;
    const iv = setInterval(() => { const el = a.current, left = sleep.end - Date.now(); if (left <= 0) { el.pause(); el.volume = 1; setSleep(null); } else if (left < 5000) el.volume = Math.max(0, left / 5000); }, 250);
    return () => clearInterval(iv);
  }, [sleep]);
  useEffect(() => { if (book.chapters !== undefined || files.length !== 1) return; readMeta(files[0]).then(async (m) => { setChs(cleanCh(m.chapters)); await patchBook({ chapters: m.chapters }); }); }, []);

  const load = (i, at = 0, play = false) => {
    const el = a.current;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = URL.createObjectURL(new Blob([files[i]], { type: mime(files[i]) }));
    partRef.current = i; startAt.current = at; setPart(i);
    el.src = urlRef.current;
    el.playbackRate = rate;
    if (play) el.play();
  };
  // Stores where playback stopped. Every start goes back 10 seconds from this.
  const save = (keepalive) => {
    const el = a.current;
    if (!el || !started.current || el.ended) return;
    onSave({ part: partRef.current, position: el.currentTime, duration: el.duration || dur, finished: false }, keepalive);
  };
  const toggle = () => { const el = a.current; el.paused ? el.play() : el.pause(); };
  const seek = (v) => { const el = a.current; el.currentTime = Math.min(Math.max(0, v), el.duration || v); setT(el.currentTime); };
  const syncToLatestPlay = async () => {
    if (!localStorage.getItem('syncKey')) { setSyncNotice('Set a sync key in Profile → Device and sync first.'); return; }
    setSyncing(true); setSyncNotice('Checking for the latest play…');
    try {
      const latest = (await pull())[book.id];
      const local = await getBook(book.id);
      if (!latest) { setSyncNotice('No synced play was found for this book.'); return; }
      if ((latest.updatedAt || 0) <= (local?.updatedAt || book.updatedAt || 0)) { setSyncNotice('This device is already at the latest saved play.'); return; }
      const nextPart = Math.max(0, Math.min(files.length - 1, Number(latest.part) || 0));
      const nextPosition = Math.max(0, Number(latest.position) || 0);
      if (latest.finished) {
        await onSave({ part: nextPart, position: nextPosition, finished: true });
        setSyncNotice(`Synced finished status from ${latest.device || 'another device'}.`);
        return;
      }
      if (nextPart === partRef.current) seek(nextPosition);
      else load(nextPart, nextPosition, !a.current.paused);
      await onSave({ part: nextPart, position: nextPosition, duration: Number(latest.duration) || dur, finished: false });
      setSyncNotice(`Synced to ${fmt(nextPosition)} from ${latest.device || 'another device'}.`);
    } catch (e) {
      setSyncNotice(String(e.message).includes('401') ? 'This sync key is not accepted by the server.' : String(e.message).includes('503') ? 'Sync storage is unavailable. Reconnect the Redis database in Vercel.' : 'Could not reach the sync server. Check the connection and try again.');
    } finally { setSyncing(false); }
  };
  const syncAction = () => localStorage.getItem('syncKey') ? <div className="player-sync" aria-live="polite">
    <button className="sync-latest" disabled={syncing} onClick={syncToLatestPlay}>{syncing ? 'Checking…' : 'Sync to latest play'}</button>
    {syncNotice && <small>{syncNotice}</small>}
  </div> : null;
  const skip = (dir) => {
    const k = tap.current;
    k.n = k.timer && k.dir === dir ? k.n + 1 : 1; k.dir = dir;
    clearTimeout(k.timer);
    seek(a.current.currentTime + dir * 10);
    setBadge(`${dir > 0 ? '+' : '-'}${k.n * 10}s`);
    k.timer = setTimeout(() => { k.timer = 0; setBadge(''); }, 700);
  };
  useEffect(() => {
    const handle = (e) => {
      const action = e.detail;
      if (action === 'play') a.current?.play().catch(() => {});
      else if (action === 'pause') a.current?.pause();
      else if (action === 'back') skip(-1);
      else if (action === 'forward') skip(1);
    };
    window.addEventListener('auris-widget-player-action', handle);
    return () => window.removeEventListener('auris-widget-player-action', handle);
  }, []);
  const ended = () => {
    const i = partRef.current;
    if (sleepRef.current?.end === 'part') { setSleep(null); onSave({ part: Math.min(i + 1, files.length - 1), position: 0, finished: i >= files.length - 1 }); if (i < files.length - 1) load(i + 1, 0, false); return; }
    if (i < files.length - 1) { onSave({ part: i + 1, position: 0, finished: false }); load(i + 1, 0, true); }
    else onSave({ part: 0, position: 0, finished: true });
  };

  useEffect(() => {
    const el = a.current;
    const fresh = !book.finished;
    load(fresh ? Math.min(book.part || 0, files.length - 1) : 0, fresh ? Math.max(0, (book.position || 0) - 10) : 0, widgetAction === 'play');
    const onMeta = () => {
      setDur(el.duration);
      if (startAt.current) el.currentTime = Math.min(startAt.current, el.duration - 1);
      if (widgetAction === 'back') el.currentTime = Math.max(0, el.currentTime - 10);
      if (widgetAction === 'forward') el.currentTime = Math.min(el.duration, el.currentTime + 10);
      startAt.current = 0; setT(el.currentTime);
    };
    el.addEventListener('loadedmetadata', onMeta);
    const hide = () => document.visibilityState !== 'visible' && save(true);
    const iv = setInterval(() => !el.paused && save(false), 30000);
    const key = (e) => {
      if (/INPUT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.code === 'Space') { e.preventDefault(); toggle(); }
      if (e.code === 'ArrowLeft') skip(-1);
      if (e.code === 'ArrowRight') skip(1);
    };
    addEventListener('keydown', key); addEventListener('pagehide', hide); document.addEventListener('visibilitychange', hide);
    return () => { clearInterval(iv); removeEventListener('keydown', key); removeEventListener('pagehide', hide); document.removeEventListener('visibilitychange', hide); el.removeEventListener('loadedmetadata', onMeta); save(false); el.pause(); URL.revokeObjectURL(urlRef.current); };
  }, []);

  useEffect(() => {
    window.AurisWidget?.publish?.(JSON.stringify({
      id: book.id, title: book.title, author: book.author || '', playing,
      position: Math.floor(t), duration: Math.floor(dur),
    }));
  }, [book.id, book.title, book.author, playing, Math.floor(t / 5), dur]);

  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    ms.metadata = new MediaMetadata({ title: book.title, artist: book.author, artwork: [{ src: cover || '/art/auris-app-icon-512.png', sizes: '512x512' }] });
    // Taskbar, lock screen and keyboard media keys: previous and next skip 10 seconds back and forward.
    const h = { play: () => a.current.play(), pause: () => a.current.pause(), previoustrack: () => skip(-1), nexttrack: () => skip(1), seekbackward: () => skip(-1), seekforward: () => skip(1), seekto: (d) => seek(d.seekTime) };
    for (const [k, fn] of Object.entries(h)) { try { ms.setActionHandler(k, fn); } catch {} }
  }, [book.title, book.author, cover]);

  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }, [playing]);
  useEffect(() => {
    if (!('mediaSession' in navigator) || !dur) return;
    try { navigator.mediaSession.setPositionState({ duration: dur, position: Math.min(t, dur), playbackRate: rate }); } catch {}
  }, [Math.floor(t / 5), dur, rate]);

  const speeds = [1, 1.25, 1.5, 1.75, 2, 0.75];
  return (
    <>
      <audio ref={a} onTimeUpdate={(e) => { const time = e.target.currentTime; setT(time); if (sleepRef.current?.end === 'chapter' && sleepRef.current.at > 0 && time >= sleepRef.current.at - 0.2) { e.target.pause(); e.target.volume = 1; setSleep(null); } }} onPlay={() => { started.current = true; setPlaying(true); }} onPause={() => { setPlaying(false); save(false); }} onEnded={ended} onError={(e) => e.target.error?.code === 4 && alert('This browser cannot play that file format. Convert it to mp3 or m4b and add it again.')} />
      {mini ? (
        <div className="mini" style={playerStyle} onClick={onExpand} role="button" aria-label="Open player">
          <span className="mbar"><span style={{ width: (dur ? (t / dur) * 100 : 0) + '%' }} /></span>
          <BookArtwork src={cover} title={book.title} author={book.author} tight />
          <span className="mt"><b>{book.title}</b><small>{book.author}</small></span>
          <button className="mbtn main" aria-label={playing ? 'Pause' : 'Play'} onClick={(e) => { e.stopPropagation(); toggle(); }}>{playing ? <svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg> : <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>}</button>
          <button className="mbtn" aria-label="Close player" onClick={(e) => { e.stopPropagation(); window.AurisWidget?.publish?.(JSON.stringify({ id: book.id, title: book.title, author: book.author || '', playing: false, position: Math.floor(t), duration: Math.floor(dur) })); onClose(); }}><svg className="x" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
        </div>
      ) : (
    <section className="player" style={playerStyle}>
      <div className="top player-top">
        <button className="circ" onClick={onBack} aria-label="Back to library"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" /></svg></button>
        <span className="player-top-label"><i />NOW LISTENING</span>
      </div>
      <div className="art"><BookArtwork src={cover} title={book.title} author={book.author} record spinning={playing} />{badge && <span className="badge">{badge}</span>}</div>
      <h2 className="bt">{book.title}</h2><p className="by">{book.author}</p>
      {chap && <p className="by chap">{chap.title}</p>}
      <div className="player-progress">
        <div className="player-times"><button className="progress-mode" disabled={!chap} onClick={() => setProgressScope(progressScope === 'title' ? 'chapter' : 'title')}>{progressScope === 'chapter' && chap ? 'Chapter' : files.length > 1 ? 'Part' : 'Title'}</button><span>{fmt(progressPosition)} / {fmt(progressDuration)}</span><span>{`−${fmt(Math.max(0, progressDuration - progressPosition))}`}</span></div>
        <div className="wave-seek">
          <div className="wave-bars" aria-hidden="true">{WAVEFORM.map((height, i) => <i key={i} className={i / WAVEFORM.length <= progressPosition / progressDuration ? 'heard' : ''} style={{ height: `${height}%` }} />)}</div>
          <input className="wave-range" type="range" min="0" max={progressDuration} step="1" value={progressPosition} aria-label="Seek audiobook" onChange={(e) => seek(progressStart + Number(e.target.value))} />
        </div>
      </div>
      {syncAction()}
      {files.length > 1 && (
        <div className="partnav">
          <button className="ghost" disabled={part === 0} onClick={() => load(part - 1, 0, playing)}>Previous part</button>
          <span>Part {part + 1} of {files.length}</span>
          <button className="ghost" disabled={part === files.length - 1} onClick={() => load(part + 1, 0, playing)}>Next part</button>
        </div>
      )}
      <div className="ctl">
        <button className={sleep ? 'ctl-icon on' : 'ctl-icon'} aria-label={sleep ? 'Sleep timer set' : 'Sleep timer'} aria-pressed={!!sleep} onClick={() => setSheet('sleep')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8 7.5 5.5M19 8l-2.5-2.5M8 19h8M9.5 21h5"/><circle cx="12" cy="13" r="6"/><path d="M12 10v3l2 1.5"/></svg></button>
        <button className="sk" aria-label="Back 10 seconds" onClick={() => skip(-1)}><svg viewBox="0 0 24 24"><path d="M17 5v14L6 12z" /></svg><small>10</small></button>
        <button className="play" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>{playing ? <svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg> : <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>}</button>
        <button className="sk" aria-label="Forward 10 seconds" onClick={() => skip(1)}><svg viewBox="0 0 24 24"><path d="M7 5v14l11-7z" /></svg><small>10</small></button>
        <button className="ctl-icon speed-control" aria-label={`Playback speed ${rate} times`} onClick={() => { const r = speeds[speeds.indexOf(rate) + 1] || 1; setRate(r); a.current.playbackRate = r; }}>{rate}x</button>
      </div>
      <div className="tools">
        {files.length === 1 && chs.length > 0 && <button className="tool" onClick={() => setSheet('chapters')}>Chapters</button>}
        <button className="tool" onClick={() => setSheet('marks')}>Bookmarks</button>
        <button className={boosted ? 'tool on' : 'tool'} aria-pressed={boosted} onClick={boost}>Boost</button>
        <button className="tool" onClick={enterFs}>Full screen</button>
      </div>
      {fs && (
        <div className="fs" style={playerStyle}>
          <button className="circ fsx" onClick={leaveFs} aria-label="Exit full screen"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
          <div className="fsart"><BookArtwork src={cover} title={book.title} author={book.author} record spinning={playing} />{badge && <span className="badge">{badge}</span>}</div>
          <p className="fstime"><b>{fmt(t)}</b> | {fmt(dur)}</p>
          <h2 className="bt">{book.title}</h2>
          {syncAction()}
          <div className="ctl">
            <button className={sleep ? 'ctl-icon on' : 'ctl-icon'} aria-label={sleep ? 'Sleep timer set' : 'Sleep timer'} aria-pressed={!!sleep} onClick={() => setSheet('sleep')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8 7.5 5.5M19 8l-2.5-2.5M8 19h8M9.5 21h5"/><circle cx="12" cy="13" r="6"/><path d="M12 10v3l2 1.5"/></svg></button>
            <button className="sk" aria-label="Back 10 seconds" onClick={() => skip(-1)}><svg viewBox="0 0 24 24"><path d="M17 5v14L6 12z" /></svg><small>10</small></button>
            <button className="play" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>{playing ? <svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg> : <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>}</button>
            <button className="sk" aria-label="Forward 10 seconds" onClick={() => skip(1)}><svg viewBox="0 0 24 24"><path d="M7 5v14l11-7z" /></svg><small>10</small></button>
            <button className="ctl-icon speed-control" aria-label={`Playback speed ${rate} times`} onClick={() => { const r = speeds[speeds.indexOf(rate) + 1] || 1; setRate(r); a.current.playbackRate = r; }}>{rate}x</button>
          </div>
        </div>
      )}
      {sheet && (
        <div className="modal" onClick={() => setSheet(null)}><div className="sheet" onClick={(e) => e.stopPropagation()}>
          {sheet === 'sleep' && <>
            <h3>Sleep timer</h3>
            {[15, 30, 45, 60].map((m) => <button key={m} className="opt" onClick={() => { a.current.volume = 1; setSleep({ end: Date.now() + m * 60000 }); setSheet(null); }}>{m} minutes</button>)}
            {chap && chapterEnd > t && <button className="opt" onClick={() => { setSleep({ end: 'chapter', at: chapterEnd }); setSheet(null); }}>End of this chapter</button>}
            {files.length > 1 && <button className="opt" onClick={() => { setSleep({ end: 'part' }); setSheet(null); }}>End of this part</button>}
            {sleep && <button className="opt danger" onClick={() => { a.current.volume = 1; setSleep(null); setSheet(null); }}>Turn off</button>}
          </>}
          {sheet === 'chapters' && <>
            <h3>Chapters</h3>
            {chs.map((c, i) => <button key={i} className="opt" style={chap === c ? { fontWeight: 700 } : null} onClick={() => jump(0, sec(c))}>{c.title || `Chapter ${i + 1}`}<small>{fmt(sec(c))}</small></button>)}
          </>}
          {sheet === 'marks' && <>
            <h3>Bookmarks</h3>
            <input placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <button className="primary" onClick={addMark}>Save moment at {fmt(t)}</button>
            {marks.map((m) => (
              <div className="rowi" key={m.id}>
                <button style={{ flex: 1, textAlign: 'left' }} onClick={() => jump(m.part, Math.max(0, m.t - 10))}>{files.length > 1 ? `Part ${m.part + 1}, ` : ''}{fmt(m.t)}{m.note ? `: ${m.note}` : ''}</button>
                <button className="ghost" onClick={() => delMark(m.id)}>Delete</button>
              </div>
            ))}
          </>}
        </div></div>
      )}
    </section>
      )}
    </>
  );
}

function Order({ items, onDone, onCancel }) {
  const [l, setL] = useState(items);
  const mv = (i, d) => { const n = [...l]; [n[i], n[i + d]] = [n[i + d], n[i]]; setL(n); };
  return (
    <div className="modal"><div className="sheet">
      <h3>Set the order of the parts</h3>
      <p className="by" style={{ margin: 0 }}>First at the top. The parts play in this order as one audiobook.</p>
      <ol className="parts">{l.map((it, i) => (
        <li key={it.file.name + i}><span>{i + 1}. {it.file.name}</span>
          <button className="ghost" disabled={!i} onClick={() => mv(i, -1)}>Up</button>
          <button className="ghost" disabled={i === l.length - 1} onClick={() => mv(i, 1)}>Down</button></li>
      ))}</ol>
      <div className="actions"><button className="ghost" onClick={onCancel}>Cancel</button><button className="primary" onClick={() => onDone(l)}>Confirm order</button></div>
    </div></div>
  );
}

function Edit({ b, onClose, auto }) {
  const [title, setTitle] = useState(b.title), [author, setAuthor] = useState(b.author || ''), [res, setRes] = useState([]), [busy, setBusy] = useState(false), [cover, setCover] = useState(null);
  const find = async () => { setBusy(true); try { setRes(await searchBooks(title)); } catch { setRes([]); } setBusy(false); };
  useEffect(() => { if (auto) find(); }, []);
  const save = async () => {
    const cur = await getBook(b.id);
    const nb = { ...cur, title: title.trim() || cur.title, author, metaAt: Date.now(), ...(cover ? { coverUrl: cover } : {}) };
    await putBook(nb);
    pushMeta(nb).catch(() => {});
    onClose();
  };
  return (
    <div className="modal"><div className="sheet">
      <h3>Book details</h3>
      <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>Author<input value={author} onChange={(e) => setAuthor(e.target.value)} /></label>
      <button className="ghost" onClick={find} disabled={busy || !title}>{busy ? 'Searching' : 'Find cover and author online'}</button>
      {res.map((r, i) => <button key={i} className="hit" onClick={() => { setTitle(r.title); setAuthor(r.author); setCover(r.coverUrl); setRes([]); }}>{r.coverUrl && <img src={r.coverUrl} alt="" />}<span><b>{r.title}</b><i>{r.author}</i></span></button>)}
      <div className="actions"><button className="ghost" onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></div>
    </div></div>
  );
}

function Setup({ onClose }) {
  const first = !device();
  const [name, setName] = useState(device() || (/Android|iPhone|iPad/i.test(navigator.userAgent) ? 'Phone' : 'PC'));
  const [k, setK] = useState(localStorage.getItem('syncKey') || ''), [s, setS] = useState('');
  const skip = () => { if (first) localStorage.setItem('deviceName', name.trim() || 'Device'); onClose(); };
  const save = async () => {
    localStorage.setItem('deviceName', name.trim() || 'Device');
    localStorage.setItem('syncKey', k.trim());
    if (!k.trim()) return onClose();
    try { await pull(); onClose(); } catch { setS('Could not connect. Check the key and that the server is set up.'); }
  };
  return (
    <div className="page"><div className="pagein">
      <div className="ptop"><span className="word"><span className="brand-spark">✦</span>AURIS</span><button className="header-action" onClick={skip}>{first ? 'Skip for now' : 'Close'}</button></div>
      <div className="setup-art"><SpaceArt scene="listener" /></div>
      <span className="eyebrow">AURIS ON THIS DEVICE</span>
      <h2 className="hl"><span>Listen anywhere.</span><br /><b>Return to your place.</b></h2>
      <p className="by">Name this device and enter your sync key. Your place in every book then follows you from PC to phone.</p>
      <label>Device name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>Sync key<input type="password" value={k} onChange={(e) => setK(e.target.value)} /></label>
      {s && <p className="note">{s}</p>}
      <button className="addbtn static" onClick={save}>Save</button>
    </div></div>
  );
}

const fmtBytes = (n) => (n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : Math.round(n / 1048576) + ' MB');

function Profile({ books, onClose, onMark, onListen, refresh, avatar, onAvatarChange }) {
  const [open, setOpen] = useState('');
  const [avatarNote, setAvatarNote] = useState('');
  const [cropSrc, setCropSrc] = useState(''), [cropImage, setCropImage] = useState(null);
  const [cropZoom, setCropZoom] = useState(1), [cropOffset, setCropOffset] = useState({ x: 0, y: 0 });
  const avatarInput = useRef(null);
  const cropStage = useRef(null), cropDrag = useRef(null);
  useEffect(() => {
    if (!cropSrc) { setCropImage(null); return; }
    let active = true;
    const img = new Image();
    img.onload = () => { if (active) setCropImage(img); };
    img.onerror = () => { if (active) setAvatarNote('Could not open that image. Try another one.'); };
    img.src = cropSrc;
    return () => { active = false; };
  }, [cropSrc]);
  const changeAvatar = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { setAvatarNote('Choose an image file.'); return; }
    setAvatarNote(''); setCropZoom(1); setCropOffset({ x: 0, y: 0 });
    setCropSrc(URL.createObjectURL(file));
  };
  const clearAvatar = () => { localStorage.removeItem('profileAvatar'); onAvatarChange(''); setAvatarNote('Profile photo removed.'); };
  const closeCrop = () => { if (cropSrc) URL.revokeObjectURL(cropSrc); setCropSrc(''); setCropImage(null); cropDrag.current = null; };
  const saveAvatarCrop = () => {
    if (!cropImage) return;
    try {
      const size = cropStage.current?.clientWidth || 320;
      const data = croppedProfileImage(cropImage, cropZoom, cropOffset, size);
      localStorage.setItem('profileAvatar', data); onAvatarChange(data);
      setAvatarNote('Profile photo updated on this device.'); closeCrop();
    } catch { setAvatarNote('Could not save that crop. Try another image.'); }
  };
  const startCropDrag = (event) => {
    if (!cropImage) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    cropDrag.current = { x: event.clientX, y: event.clientY, offset: cropOffset };
  };
  const moveCrop = (event) => {
    if (!cropDrag.current || !cropImage) return;
    const stageSize = cropStage.current?.clientWidth || 320;
    const scale = Math.max(stageSize / cropImage.naturalWidth, stageSize / cropImage.naturalHeight) * cropZoom;
    const maxX = Math.max(0, (cropImage.naturalWidth * scale - stageSize) / 2);
    const maxY = Math.max(0, (cropImage.naturalHeight * scale - stageSize) / 2);
    const x = cropDrag.current.offset.x + event.clientX - cropDrag.current.x;
    const y = cropDrag.current.offset.y + event.clientY - cropDrag.current.y;
    setCropOffset({ x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) });
  };
  const marks = books.flatMap((b) => (b.marks || []).map((m) => ({ b, m }))).sort((x, y) => y.m.at - x.m.at);
  const done = books.filter((b) => b.finished);
  const cat = (k, title, count, body) => (
    <section className="cat">
      <button className="cathead" aria-expanded={open === k} onClick={() => setOpen(open === k ? '' : k)}><span>{title}{count != null ? ` (${count})` : ''}</span><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" /></svg></button>
      {open === k && <div className="catbody">{body}</div>}
    </section>
  );
  return (
    <>
    <div className="page"><div className="pagein">
      <div className="ptop"><button className="circ" onClick={onClose} aria-label="Back"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" /></svg></button><span className="word" style={{ textAlign: 'center' }}>Profile</span><span style={{ width: 42 }} /></div>
      <section className="profile-identity">
        <button className="profile-avatar" onClick={() => avatarInput.current?.click()} aria-label="Choose profile photo">
          {avatar ? <img src={avatar} alt="Profile" /> : <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>}
          <span aria-hidden="true">＋</span>
        </button>
        <input ref={avatarInput} className="avatar-file" type="file" accept="image/*" onChange={changeAvatar} />
        <h2>{device() || 'Your profile'}</h2>
        <div className="profile-photo-actions"><button className="ghost" onClick={() => avatarInput.current?.click()}>{avatar ? 'Change photo' : 'Add photo'}</button>{avatar && <button className="ghost" onClick={clearAvatar}>Remove</button>}</div>
        {avatarNote && <p className="profile-note" role="status">{avatarNote}</p>}
      </section>
      {cat('dev', 'Device and sync', null, <DeviceBox />)}
      {cat('marks', 'Bookmarks', marks.length, marks.length ? marks.map(({ b, m }) => (
        <div className="rowi" key={m.id}>
          <button style={{ flex: 1, textAlign: 'left' }} onClick={() => onMark(b, m)}><b>{b.title}</b><small>{b.parts.length > 1 ? `Part ${m.part + 1}, ` : ''}{fmt(m.t)}{m.note ? `: ${m.note}` : ''}</small></button>
          <button className="ghost" onClick={async () => { await putBook({ ...b, marks: b.marks.filter((x) => x.id !== m.id) }); refresh(); }}>Delete</button>
        </div>
      )) : <p className="by">No bookmarks yet. Save a moment from the player.</p>)}
      {cat('done', 'Finished books', done.length, done.length ? done.map((b) => (
        <div className="rowi" key={b.id}><div><b>{b.title}</b><small>{b.author}</small></div><button className="ghost" onClick={() => onListen(b)}>Listen again</button></div>
      )) : <p className="by">No finished books yet.</p>)}
      {cat('store', 'Storage', null, <StorageBox books={books} />)}
    </div></div>
    {cropSrc && <div className="modal crop-modal" onClick={(event) => { if (event.target === event.currentTarget) closeCrop(); }}>
      <div className="sheet crop-sheet" role="dialog" aria-modal="true" aria-labelledby="crop-title">
        <h3 id="crop-title">Crop profile photo</h3>
        <p className="by crop-instructions">Drag the photo to center the part you want. Adjust the zoom below.</p>
        <div ref={cropStage} className="crop-stage" onPointerDown={startCropDrag} onPointerMove={moveCrop} onPointerUp={() => { cropDrag.current = null; }} onPointerCancel={() => { cropDrag.current = null; }}>
          {cropImage ? <img src={cropSrc} alt="Photo crop preview" draggable="false" style={{ left: `calc(50% + ${cropOffset.x}px)`, top: `calc(50% + ${cropOffset.y}px)`, transform: `translate(-50%, -50%) scale(${cropZoom})` }} /> : <span>Loading image…</span>}
        </div>
        <label className="crop-zoom">Zoom<input type="range" min="1" max="3" step="0.02" value={cropZoom} onChange={(event) => { setCropZoom(Number(event.target.value)); setCropOffset({ x: 0, y: 0 }); }} /></label>
        <div className="actions"><button className="ghost" onClick={closeCrop}>Cancel</button><button className="primary" disabled={!cropImage} onClick={saveAvatarCrop}>Use photo</button></div>
      </div>
    </div>}
    </>
  );
}

function DeviceBox() {
  const [unlocked, setUnlocked] = useState(false), [pw, setPw] = useState(''), [err, setErr] = useState('');
  const [name, setName] = useState(device()), [k, setK] = useState(localStorage.getItem('syncKey') || ''), [s, setS] = useState('');
  useEffect(() => {
    if (!k) { setS('Add the same sync key on your other device to sync.'); return; }
    let active = true;
    pull().then(() => { if (active) setS('Connected to the sync server.'); }).catch((e) => { if (active) setS(String(e.message).includes('503') ? 'Sync storage is unavailable. Reconnect the Redis database.' : 'Could not connect. Check this device’s sync key and server.'); });
    return () => { active = false; };
  }, []);
  const unlock = async () => {
    try { await verifyPassKey(pw); setUnlocked(true); setErr(''); }
    catch (e) { setErr(e.message === 'passkey service unavailable' ? 'Pass key service is not configured on the server.' : 'Wrong pass key.'); }
  };
  const save = async () => {
    localStorage.setItem('deviceName', name.trim() || 'Device');
    localStorage.setItem('syncKey', k.trim());
    if (!k.trim()) { setS('Saved on this device. Add the same sync key on your other device to sync.'); return; }
    try { await pull(); setS('Connected. Use this same sync key on your other device.'); }
    catch (e) { setS(String(e.message).includes('503') ? 'Saved, but Redis storage is unavailable. Reconnect the database in Vercel.' : 'Saved, but could not connect. Check the sync key and server.'); }
  };
  if (!unlocked) return (<>
    <p className="by">Enter your pass key to change the device name or the sync key.</p>
    <input type="password" placeholder="Pass key" value={pw} onChange={(e) => setPw(e.target.value)} />
    <button className="primary" onClick={unlock}>Unlock</button>{err && <p className="note">{err}</p>}
  </>);
  return (<>
    <label>Device name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
    <label>Sync key<input type="password" value={k} onChange={(e) => setK(e.target.value)} /></label>
    {s && <p className="note">{s}</p>}
    <button className="primary" onClick={save}>Save</button>
  </>);
}

function StorageBox({ books }) {
  const [rows, setRows] = useState([]), [est, setEst] = useState(null);
  const load = async () => {
    const out = [];
    for (const b of books) { let size = 0; for (let i = 0; i < b.parts.length; i++) size += (await readLocal(`${b.id}_${i}`))?.size || 0; if (size) out.push({ b, size }); }
    setRows(out); setEst(await navigator.storage?.estimate?.());
  };
  useEffect(() => { load(); }, [books]);
  const del = async (list, what) => {
    if (!confirm(`Delete ${what}? You will pick the file again the next time you play it. Your position stays synced.`)) return;
    for (const { b } of list) for (let i = 0; i < b.parts.length; i++) await removeLocal(`${b.id}_${i}`);
    load();
  };
  if (!rows.length) return <p className="by">No saved copies on this device.{est ? ` AURIS uses ${fmtBytes(est.usage)}.` : ''}</p>;
  return (<>
    <p className="by">Copies use {fmtBytes(rows.reduce((n, r) => n + r.size, 0))}{est ? ` of ${fmtBytes(est.quota)} available` : ''}.</p>
    {rows.map(({ b, size }) => <div className="rowi" key={b.id}><div><b>{b.title}</b><small>{fmtBytes(size)}</small></div><button className="ghost" onClick={() => del([{ b }], `the copy of "${b.title}"`)}>Delete copy</button></div>)}
    <button className="opt danger" onClick={() => del(rows, 'all copies')}>Delete all copies</button>
  </>);
}

function Naming({ n, onCancel, onDone }) {
  const [t, setT] = useState(n.guess);
  return (
    <div className="modal"><div className="sheet">
      <h3>What is this book called?</h3>
      <p className="by" style={{ margin: 0 }}>The file has no title. Enter the book name and AURIS finds the author and cover online.</p>
      <label>Book name<input autoFocus value={t} onChange={(e) => setT(e.target.value)} /></label>
      <div className="actions"><button className="ghost" onClick={onCancel}>Cancel</button><button className="primary" disabled={!t.trim()} onClick={() => onDone(t.trim())}>Continue</button></div>
    </div></div>
  );
}
