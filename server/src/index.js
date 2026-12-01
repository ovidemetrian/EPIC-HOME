// EPIC HOME Server — local-first home audio brain for the EPIC HOME panel.
// Sonos control on the LAN + a music library from the local drive and the NAS. No cloud needed.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { House } from './sonos.js';
import { Library } from './library.js';
import { DEFAULT_SCENES, runScene, doctor, learnHouse, trackForSonos } from './scenes.js';
import { HomeAssistant, DEFAULT_HA_SCENES, runHaScene } from './ha.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = process.env.EPIC_CONFIG || path.join(ROOT, 'config.json');
const DATA = process.env.EPIC_DATA || path.join(ROOT, 'data');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
// The EPIC HOME panel itself (the same one as the GitHub demo), served live from the box at /panel/
// The Möbius Bar Mini Player, served from the box at /mini/ so it can send songs from the phone to the rooms
const MINI = process.env.EPIC_MINI || [path.join(ROOT, 'mini'), path.join(ROOT, '..', '..', 'PLAY-IT-COOL')].find(d => fs.existsSync(path.join(d, 'index.html'))) || null;
const PANEL = process.env.EPIC_PANEL || [path.join(ROOT, 'panel'), path.join(ROOT, '..')].find(d => fs.existsSync(path.join(d, 'index.html')) && fs.existsSync(path.join(d, 'theme.js'))) || null;

let config = {};
try { config = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); }
catch { config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8')); log(`no config.json yet, using the example (${CONFIG})`); }
const saveConfig = () => fsp.writeFile(CONFIG, JSON.stringify(config, null, 2));
const scenes = () => ({ ...DEFAULT_SCENES, ...(config.scenes || {}) });

const port = +process.env.PORT || config.port || 8080;
const lanIp = config.publicHost || Object.values(os.networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address || '127.0.0.1';
const baseUrl = `http://${lanIp}:${port}`; // what the speakers use to pull music from this box

const house = new House({ seeds: config.sonosHosts || [], iface: config.networkInterface || undefined, log });
const ha = new HomeAssistant({ ...(config.homeAssistant || {}), log });
const haScenes = () => {
  const out = { ...DEFAULT_HA_SCENES, ...(config.haScenes || {}) };
  const night = config.homeAssistant?.nightTemperature;
  if (night && out.goodnight === DEFAULT_HA_SCENES.goodnight) out.goodnight = out.goodnight.map(a => a.service === 'climate.set_temperature' ? { ...a, data: { temperature: night } } : a);
  return out;
};
const library = new Library({ folders: config.musicFolders || [], cacheFile: path.join(DATA, 'library.json'), log });
const recent = []; const note = s => { recent.unshift({ t: new Date().toISOString(), s }); recent.length = Math.min(recent.length, 100); log(s); };

// ---------- HTTP ----------
const routes = [];
const on = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (req.method === 'OPTIONS') return res.writeHead(204).end();

  // Speakers fetch music and covers without a token; everything else is guarded if a token is set.
  let m;
  if ((m = /^\/media\/([0-9a-f]{16})(\.\w+)?$/.exec(url.pathname)) && (req.method === 'GET' || req.method === 'HEAD')) return library.stream(req, res, m[1]);
  if ((m = /^\/art\/([0-9a-f]{16})$/.exec(url.pathname))) return library.art(res, m[1]);

  if (url.pathname.startsWith('/api/')) {
    if (config.token && req.headers.authorization !== `Bearer ${config.token}` && url.searchParams.get('token') !== config.token) return json(res, 401, { error: 'Wrong or missing token' });
    if (url.pathname === '/api/upload' && req.method === 'POST') return upload(req, res, url).catch(e => json(res, 400, { error: e.message }));
    const r = routes.find(r => r.method === req.method && r.re.test(url.pathname));
    if (!r) return json(res, 404, { error: 'No such endpoint' });
    try {
      const body = req.method === 'POST' ? await readJson(req) : {};
      const out = await r.fn({ params: Object.fromEntries(Object.entries(r.re.exec(url.pathname).groups || {}).map(([k, v]) => [k, decodeURIComponent(v)])), query: url.searchParams, body });
      return json(res, 200, out ?? { ok: true });
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (url.pathname === '/panel') { res.writeHead(302, { Location: '/panel/' }).end(); return; }
  if (url.pathname.startsWith('/panel/')) return servePanel(url.pathname.slice(7), res, /[?&]tour\b/.test(url.search));
  if (url.pathname === '/mini') { res.writeHead(302, { Location: '/mini/' }).end(); return; }
  if (url.pathname.startsWith('/mini/')) return serveApp(MINI, url.pathname.slice(6), res, '<script src="/mini-live.js"></script>');
  return serveStatic(url.pathname, res);
});

// The panel goes out unchanged except for two lines: a LIVE flag up top, and the live bridge at the end.
function servePanel(rel, res, tour) {
  if (!PANEL) return res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Panel files not installed on this box');
  const file = path.normalize(path.join(PANEL, rel || 'index.html'));
  if (!(file === PANEL || file.startsWith(PANEL + path.sep)) || /[\\/](server|node_modules|\.git)([\\/]|$)/.test(file.slice(PANEL.length))) return res.writeHead(403).end();
  fs.readFile(file, (err, buf) => {
    if (err) return res.writeHead(404).end('Not found');
    if (path.basename(file) === 'index.html' && !tour) { // the manual's tour panel stays a demo, even on the box
      const html = buf.toString('utf8')
        .replace('<head>', `<head><script>window.EPIC_LIVE=1;try{localStorage.setItem('epicHomeSetup','done')}catch(e){}</script>`)
        .replace(/<\/body>(?![\s\S]*<\/body>)/, '<script src="/live.js"></script></body>');
      return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(html);
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(buf);
  });
}

// Any app folder served from the box: only its own files, with one line added before </body> on its page.
function serveApp(dir, rel, res, inject) {
  if (!dir) return res.writeHead(404, { 'Content-Type': 'text/plain' }).end('This app is not installed on the box');
  const file = path.normalize(path.join(dir, rel || 'index.html'));
  if (!(file === dir || file.startsWith(dir + path.sep)) || /[\\/](node_modules|\.git)([\\/]|$)/.test(file.slice(dir.length))) return res.writeHead(403).end();
  fs.readFile(file, (err, buf) => {
    if (err) return res.writeHead(404).end('Not found');
    if (path.basename(file) === 'index.html') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      .end(buf.toString('utf8').replace(/<\/body>(?![\s\S]*<\/body>)/, inject + '</body>'));
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(buf);
  });
}

// A song sent from a phone: saved in "From phones" inside the music library, once. The same song sent twice is kept once.
const UPLOAD_MAX = 600 * 1024 * 1024;
function uploadDir() { return config.uploadFolder || path.join(config.musicFolders?.[0] || path.join(DATA, 'music'), 'From phones'); }
async function upload(req, res, url) {
  const name = path.basename(String(url.searchParams.get('name') || 'song.mp3')).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 140) || 'song.mp3';
  if (!Library.isAudio(name)) throw new Error('That file is not a song the speakers can play.');
  const dir = uploadDir(); await fsp.mkdir(dir, { recursive: true });
  if (!library.folders.some(f => dir === f || dir.startsWith(f + path.sep))) library.folders.push(dir);
  const tmp = path.join(dir, `.incoming-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const hash = crypto.createHash('sha1'); let size = 0;
  await new Promise((ok, fail) => {
    const out = fs.createWriteStream(tmp);
    req.on('data', c => { size += c.length; if (size > UPLOAD_MAX) { req.destroy(); out.destroy(); fail(new Error('That file is too big for a song.')); return; } hash.update(c); });
    req.on('error', fail); out.on('error', fail); out.on('finish', ok);
    req.pipe(out);
  }).catch(async e => { await fsp.rm(tmp, { force: true }); throw e; });
  const sha = hash.digest('hex');
  const known = library.bySha(sha);
  if (known) { await fsp.rm(tmp, { force: true }); return json(res, 200, { ...pub(known), known: true }); }
  let final = path.join(dir, name), n = 1;
  while (fs.existsSync(final)) final = path.join(dir, `${path.basename(name, path.extname(name))} (${++n})${path.extname(name)}`);
  await fsp.rename(tmp, final);
  const t = await library.addFile(final, dir, { sha });
  note(`Song from a phone: ${t.title}${t.artist ? ` · ${t.artist}` : ''}`);
  return json(res, 200, { ...pub(t), known: false });
}

function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(obj)); }
function readJson(req) { return new Promise(r => { let d = ''; req.on('data', c => { d += c; if (d.length > 1e6) req.destroy(); }); req.on('end', () => { try { r(d ? JSON.parse(d) : {}); } catch { r({}); } }); }); }
const TYPES = { '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
function serveStatic(p, res) {
  const pub = path.join(ROOT, 'public');
  const file = path.normalize(path.join(pub, p === '/' ? 'index.html' : p));
  if (!file.startsWith(pub)) return res.writeHead(403).end();
  fs.readFile(file, (err, buf) => err ? res.writeHead(404).end('Not found') : res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(buf));
}

const room = name => { const p = house.room(name); if (!p) throw new Error(`No room called "${name}". Try Refresh.`); return p; };
const lead = name => house.coordinatorOf(room(name));
const ensure = async () => { if (!house.players.size) await house.refresh(); };

// ---------- API: house ----------
on('GET', '/api/status', async () => { await ensure().catch(() => {}); return { server: { baseUrl, version: '1.0.0' }, house: house.snapshot(), library: library.status(), scenes: Object.entries(scenes()).map(([id, s]) => ({ id, label: s.label, confirm: !!s.confirm })), recent: recent.slice(0, 20) }; });
on('POST', '/api/refresh', () => house.refresh());

on('GET', '/api/rooms', async () => {
  await house.refresh();   // always the real layout: groups change from scenes, the Sonos app, Claude or a keypad
  return Promise.all(house.groups.map(async g => {
    const c = house.players.get(g.coordinator);
    const [state, now, vols] = await Promise.all([c.state().catch(() => 'UNKNOWN'), c.nowPlaying().catch(() => ({})),
      Promise.all(g.members.map(m => house.players.get(m.uuid).volume().catch(() => null)))]);
    return { group: g.members.map(m => m.name).join(' + '), coordinator: c.name, state, now,
      rooms: g.members.map((m, i) => ({ name: m.name, model: m.model, volume: vols[i] })) };
  }));
});

// ---------- API: one room ----------
on('POST', '/api/rooms/:room/play',  async ({ params }) => { await ensure(); await lead(params.room).play(); note(`play in ${params.room}`); });
on('POST', '/api/rooms/:room/pause', async ({ params }) => { await ensure(); await lead(params.room).pause(); note(`pause in ${params.room}`); });
on('POST', '/api/rooms/:room/next',  async ({ params }) => { await ensure(); await lead(params.room).next(); });
on('POST', '/api/rooms/:room/prev',  async ({ params }) => { await ensure(); await lead(params.room).prev(); });
on('POST', '/api/rooms/:room/seek',  async ({ params, body }) => { await ensure(); await lead(params.room).seek(body.seconds); });
on('POST', '/api/rooms/:room/volume', async ({ params, body }) => { await ensure(); await room(params.room).setVolume(body.volume); });
on('POST', '/api/rooms/:room/group-volume', async ({ params, body }) => { await ensure(); await lead(params.room).setGroupVolume(body.volume); });
on('POST', '/api/rooms/:room/mute', async ({ params, body }) => { await ensure(); await room(params.room).setMute(body.mute !== false); });
on('POST', '/api/rooms/:room/tv',    async ({ params }) => { await ensure(); const p = room(params.room); await p.leave().catch(() => {}); await p.tv(); await p.play().catch(() => {}); note(`TV in ${params.room}`); });
on('POST', '/api/rooms/:room/night', async ({ params, body }) => { await ensure(); await room(params.room).nightMode(body.on !== false); });
on('POST', '/api/rooms/:room/speech', async ({ params, body }) => { await ensure(); await room(params.room).speech(body.on !== false); });
on('POST', '/api/rooms/:room/sleep', async ({ params, body }) => { await ensure(); await lead(params.room).sleep(+body.minutes || 0); });
on('POST', '/api/rooms/:room/join',  async ({ params, body }) => { await ensure(); await room(params.room).join(lead(body.to).uuid); note(`${params.room} joined ${body.to}`); return house.refresh(); });
on('POST', '/api/rooms/:room/leave', async ({ params }) => { await ensure(); await room(params.room).leave(); note(`${params.room} on its own`); return house.refresh(); });

// Local music to a room: { album } | { tracks:[ids] } | { search } | { shuffle:true, genre }
on('POST', '/api/rooms/:room/library', async ({ params, body }) => {
  await ensure();
  let tracks;
  if (body.album) tracks = (library.album(body.album)?.tracks || []).map(id => library.get(id));
  else if (body.tracks) tracks = body.tracks.map(id => library.get(id)).filter(Boolean);
  else if (body.search) tracks = library.search(body.search);
  else tracks = library.shuffle(body.count || 50, body.genre ? t => t.genre.toLowerCase().includes(String(body.genre).toLowerCase()) : null);
  if (!tracks.length) throw new Error('Nothing in the library matches.');
  const p = lead(params.room);
  await p.playTracks(tracks.map(t => trackForSonos(t, baseUrl)), +body.startAt || 0);
  note(`library → ${p.name}: ${tracks.length} tracks`);
  return { playing: tracks.length, first: tracks[+body.startAt || 0]?.title };
});

// ---------- API: library ----------
on('GET', '/api/library', () => library.status());
on('POST', '/api/library/scan', () => library.scan());
on('GET', '/api/library/albums', () => library.albums().map(a => ({ ...a, tracks: a.tracks.length })));
on('GET', '/api/library/album/:id', ({ params }) => { const a = library.album(params.id); if (!a) throw new Error('No such album'); return { ...a, tracks: a.tracks.map(id => pub(library.get(id))) }; });
on('GET', '/api/library/artists', () => library.artists());
on('GET', '/api/library/search', ({ query }) => library.search(query.get('q')).map(pub));
const pub = t => ({ id: t.id, title: t.title, artist: t.artist, album: t.album, track: t.track, duration: t.duration, art: t.hasArt ? `/art/${t.id}` : null, url: `/media/${t.id}` });

// ---------- API: scenes, fix-it, installer ----------
// A scene is sound (the speakers, straight from the box) plus lights, locks and climate (through Home Assistant).
on('POST', '/api/scene/:id', async ({ params, body }) => {
  const scene = scenes()[params.id];
  if (!scene) throw new Error(`No scene called "${params.id}".`);
  const done = [], warnings = [];
  try { done.push(...(await runScene({ house, library, baseUrl, scene, id: params.id, room: body.room, log: note })).done); }
  catch (e) { if (!ha.configured) throw e; warnings.push(`Sound: ${e.message}`); }
  const h = await runHaScene({ ha, actions: haScenes()[params.id], room: body.room, log: note });
  done.push(...h.done); warnings.push(...h.warnings);
  if (!done.length && warnings.length) throw new Error(warnings.join(' '));
  warnings.forEach(w => note(`Warning: ${w}`));
  return { scene: scene.label, done, warnings };
});
async function fullDoctor(repair) {
  const r = await doctor({ house, library, config, repair, log: note });
  if (ha.configured) {
    try {
      const s = await ha.summary();
      s.unavailable.forEach(n => r.issues.push({ kind: 'ha-offline', text: `${n} is not answering Home Assistant (power, battery or radio range).`, repairable: false }));
    } catch (e) { r.issues.push({ kind: 'ha', text: `Home Assistant is not reachable: ${e.message}`, repairable: false }); }
    r.ok = r.issues.length === 0;
  }
  return r;
}
on('GET', '/api/doctor', () => fullDoctor(false));
on('POST', '/api/doctor/repair', async () => { const r = await fullDoctor(true); r.fixed.forEach(note); return r; });

// ---------- API: Home Assistant ----------
on('GET', '/api/ha', async () => {
  if (!ha.configured) return { configured: false, url: config.homeAssistant?.url || '' };
  try { return { configured: true, connected: true, url: ha.url, ...(await ha.summary()) }; }
  catch (e) { return { configured: true, connected: false, url: ha.url, error: e.message }; }
});
on('POST', '/api/config/ha', async ({ body }) => {
  const url = String(body.url || '').trim(), token = String(body.token || '').trim() || config.homeAssistant?.token || '';
  const test = new HomeAssistant({ url, token });
  await test.ping();   // only save what actually works
  config.homeAssistant = { ...(config.homeAssistant || {}), url, token };
  ha.url = test.url; ha.token = token; await saveConfig();
  note(`Home Assistant connected at ${ha.url}`);
  return { configured: true, connected: true, url: ha.url, ...(await ha.summary()) };
});
on('POST', '/api/ha/service', async ({ body }) => {
  const [domain, service] = String(body.service || '').split('.');
  if (!domain || !service) throw new Error('service must look like light.turn_on');
  await ha.service(domain, service, { ...(body.data || {}), ...(body.entity_id ? { entity_id: body.entity_id } : {}) });
  note(`Home Assistant: ${body.service}${body.entity_id ? ` → ${[].concat(body.entity_id).join(', ')}` : ''}`);
});
on('POST', '/api/setup/learn', async () => { const r = await learnHouse({ house, config }); await saveConfig(); note(`Installer: learned ${r.rooms.length} rooms, ${r.zones.length} zones`); return r; });
on('GET', '/api/config', () => ({ ...config, token: config.token ? '••••' : '', homeAssistant: config.homeAssistant ? { ...config.homeAssistant, token: config.homeAssistant.token ? '••••' : '' } : undefined }));
on('POST', '/api/config/folders', async ({ body }) => {
  if (!Array.isArray(body.folders)) throw new Error('folders must be a list');
  config.musicFolders = library.folders = body.folders.map(String); await saveConfig(); return library.scan();
});

// ---------- Start ----------
await library.load();
server.listen(port, async () => {
  log(`EPIC HOME Server on ${baseUrl}`);
  library.scan().catch(e => log('scan:', e.message));
  house.refresh().then(s => log(`Sonos: ${s.groups.length} groups, ${house.players.size} rooms`)).catch(e => log('Sonos:', e.message));
});

// Rescan the drives now and then (new music on the NAS shows up by itself).
setInterval(() => library.scan().catch(() => {}), (config.rescanMinutes || 30) * 60_000);
// The client never calls: check the house every few minutes and regroup split zones on its own.
if (config.autoRepair !== false) setInterval(async () => {
  try { const r = await fullDoctor(true); r.fixed.forEach(f => note(`Auto-repair: ${f}`)); } catch {}
}, (config.doctorMinutes || 5) * 60_000);
