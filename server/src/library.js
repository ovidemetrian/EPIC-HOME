// EPIC HOME Server: the music library. Local drive + NAS folders, indexed and streamed to Sonos.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseFile } from 'music-metadata';

const AUDIO = { '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.aif': 'audio/aiff', '.aiff': 'audio/aiff' };

const idFor = file => crypto.createHash('sha1').update(file).digest('hex').slice(0, 16);

export class Library {
  constructor({ folders = [], cacheFile, log = () => {} }) {
    this.folders = folders; this.cacheFile = cacheFile; this.log = log;
    this.tracks = new Map(); this.scanning = false; this.lastScan = null; this.problems = [];
  }

  async load() {
    try {
      const c = JSON.parse(await fsp.readFile(this.cacheFile, 'utf8'));
      for (const t of c.tracks) this.tracks.set(t.id, t);
      this.lastScan = c.lastScan;
      this.log(`library: ${this.tracks.size} tracks from cache`);
    } catch { /* first run */ }
  }

  async save() {
    if (!this.cacheFile) return;
    await fsp.mkdir(path.dirname(this.cacheFile), { recursive: true });
    await fsp.writeFile(this.cacheFile, JSON.stringify({ lastScan: this.lastScan, tracks: [...this.tracks.values()] }));
  }

  // Rescan every folder. Unchanged files keep their tags; a NAS that is offline is reported, not wiped.
  async scan() {
    if (this.scanning) return this.status();
    this.scanning = true; this.problems = [];
    const seen = new Set(); const offline = [];
    try {
      for (const root of this.folders) {
        try { await fsp.access(root, fs.constants.R_OK); }
        catch { offline.push(root); this.problems.push(`Folder not reachable: ${root} (drive unplugged or NAS not mounted?)`); continue; }
        for await (const file of walk(root)) {
          const ext = path.extname(file).toLowerCase(); if (!AUDIO[ext]) continue;
          const id = idFor(file); seen.add(id);
          let st; try { st = await fsp.stat(file); } catch { continue; }
          const old = this.tracks.get(id);
          if (old && old.mtime === st.mtimeMs && old.size === st.size) continue;
          this.tracks.set(id, await describe(file, id, ext, st, root));
        }
      }
      // forget files that are gone, except from folders that are offline right now
      for (const [id, t] of this.tracks) if (!seen.has(id) && !offline.some(r => t.file.startsWith(r))) this.tracks.delete(id);
      this.lastScan = new Date().toISOString();
      await this.save();
      this.log(`library: ${this.tracks.size} tracks${offline.length ? `, offline: ${offline.join(', ')}` : ''}`);
    } finally { this.scanning = false; }
    return this.status();
  }

  // A song sent from a phone: already saved in a music folder, add it now instead of waiting for the next scan.
  async addFile(file, root, extra = {}) {
    const ext = path.extname(file).toLowerCase();
    if (!AUDIO[ext]) throw new Error('That file is not a song the speakers can play.');
    const id = idFor(file), st = await fsp.stat(file);
    const t = { ...(await describe(file, id, ext, st, root)), ...extra };
    this.tracks.set(id, t); await this.save();
    return t;
  }
  bySha(sha) { return [...this.tracks.values()].find(t => t.sha === sha && fs.existsSync(t.file)) || null; }
  static isAudio(name) { return !!AUDIO[path.extname(name).toLowerCase()]; }

  status() { return { tracks: this.tracks.size, folders: this.folders, lastScan: this.lastScan, scanning: this.scanning, problems: this.problems }; }

  get(id) { return this.tracks.get(id) || null; }

  list() { return [...this.tracks.values()].sort(byAlbum); }

  artists() { return group(this.list(), t => t.albumArtist || t.artist); }
  albums() {
    const m = new Map();
    for (const t of this.list()) {
      const k = `${t.albumArtist || t.artist}\u0000${t.album}`;
      if (!m.has(k)) m.set(k, { id: idFor(k), album: t.album, artist: t.albumArtist || t.artist, year: t.year, art: t.hasArt ? t.id : null, tracks: [] });
      m.get(k).tracks.push(t.id);
    }
    return [...m.values()].sort((a, b) => a.artist.localeCompare(b.artist) || a.album.localeCompare(b.album));
  }
  album(id) { return this.albums().find(a => a.id === id) || null; }

  search(q, limit = 60) {
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return this.list().filter(t => { const h = `${t.title} ${t.artist} ${t.album} ${t.genre}`.toLowerCase(); return words.every(w => h.includes(w)); }).slice(0, limit);
  }
  genre(g) { const k = String(g).toLowerCase(); return this.list().filter(t => t.genre.toLowerCase().includes(k)); }
  shuffle(n = 50, filter) { const a = (filter ? this.list().filter(filter) : this.list()); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); }

  // Stream a file to Sonos (or a browser) with byte-range support so seeking works.
  stream(req, res, id) {
    const t = this.get(id);
    if (!t) { res.writeHead(404).end(); return; }
    fs.stat(t.file, (err, st) => {
      if (err) { res.writeHead(410, { 'Content-Type': 'text/plain' }).end('File is gone or the NAS is offline'); return; }
      const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
      const head = { 'Content-Type': t.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
      if (range) {
        let start = range[1] === '' ? st.size - +range[2] : +range[1];
        let end = range[1] !== '' && range[2] !== '' ? +range[2] : st.size - 1;
        if (start >= st.size || start < 0 || end < start) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end(); return; }
        end = Math.min(end, st.size - 1);
        res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(t.file, { start, end }).pipe(res);
      } else {
        res.writeHead(200, { ...head, 'Content-Length': st.size });
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(t.file).pipe(res);
      }
    });
  }

  async art(res, id) {
    const t = this.get(id);
    try {
      const meta = await parseFile(t.file, { skipCovers: false, duration: false });
      const pic = meta.common.picture?.[0];
      if (!pic) throw 0;
      res.writeHead(200, { 'Content-Type': pic.format || 'image/jpeg', 'Cache-Control': 'max-age=86400' }).end(Buffer.from(pic.data));
    } catch {
      // folder.jpg / cover.jpg next to the file
      const dir = t ? path.dirname(t.file) : null;
      for (const n of ['cover.jpg', 'folder.jpg', 'Cover.jpg', 'Folder.jpg', 'cover.png', 'front.jpg']) {
        if (dir && fs.existsSync(path.join(dir, n))) { res.writeHead(200, { 'Content-Type': n.endsWith('png') ? 'image/png' : 'image/jpeg' }); fs.createReadStream(path.join(dir, n)).pipe(res); return; }
      }
      res.writeHead(404).end();
    }
  }
}

async function* walk(dir) {
  let entries; try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === '@eaDir' || e.name === '#recycle') continue; // hidden + Synology/QNAP system folders
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p); else if (e.isFile()) yield p;
  }
}

async function describe(file, id, ext, st, root) {
  // Fallback from the folders: Music/Artist/Album/01 Title.mp3
  const rel = path.relative(root, file).split(path.sep);
  const base = path.basename(file, ext).replace(/^\d+[\s.\-_]+/, '');
  const t = { id, file, mime: AUDIO[ext], size: st.size, mtime: st.mtimeMs, title: base, artist: rel.length >= 3 ? rel[rel.length - 3] : 'Unknown artist',
    albumArtist: '', album: rel.length >= 2 ? rel[rel.length - 2] : 'Unknown album', genre: '', year: null, track: 0, disc: 0, duration: 0, hasArt: false };
  try {
    const m = await parseFile(file, { duration: false, skipCovers: false });
    const c = m.common;
    Object.assign(t, { title: c.title || t.title, artist: c.artist || t.artist, albumArtist: c.albumartist || '', album: c.album || t.album,
      genre: (c.genre || []).join(', '), year: c.year || null, track: c.track?.no || 0, disc: c.disk?.no || 0,
      duration: Math.round(m.format.duration || 0), hasArt: !!c.picture?.length });
  } catch { /* unreadable tags: folder names are good enough */ }
  if (!t.hasArt) t.hasArt = ['cover.jpg', 'folder.jpg', 'Cover.jpg', 'Folder.jpg', 'cover.png', 'front.jpg'].some(n => fs.existsSync(path.join(path.dirname(file), n)));
  return t;
}

const byAlbum = (a, b) => (a.albumArtist || a.artist).localeCompare(b.albumArtist || b.artist) || a.album.localeCompare(b.album) || a.disc - b.disc || a.track - b.track || a.title.localeCompare(b.title);
function group(list, key) { const m = new Map(); for (const t of list) { const k = key(t); m.set(k, (m.get(k) || 0) + 1); } return [...m].map(([name, tracks]) => ({ name, tracks })); }
