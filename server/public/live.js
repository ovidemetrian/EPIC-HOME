/* EPIC HOME LIVE: the same panel as the demo, but every press reaches real speakers through the box.
   Loaded by the EPIC HOME Server after the panel's own script. The panel stays exactly as designed;
   this file swaps its pretend house for the real one and keeps the two in step, both ways:
   - panel → speakers: after every redraw, whatever changed (play, pause, volume, mute, groups, source, scenes) is sent to the box
   - speakers → panel: every few seconds the box reports the real state, so changes from the Sonos app or Claude show up here
   Voice works the same way: what a person says changes the panel, and the panel's change goes to the speakers. */
(() => {
  const TOKEN = (() => { try { return localStorage.getItem('epicToken') || ''; } catch { return ''; } })();
  const api = async (path, body) => {
    const r = await fetch('/api' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'The box said no (' + r.status + ')'); return j;
  };
  const enc = encodeURIComponent;
  const TV_MODELS = /arc|beam|ray|playbar|playbase|amp/i;

  let real = [];            // real room names, in panel order
  let snap = null;          // what the speakers were last told / last reported
  let applying = false;     // true while the panel is being redrawn from reality (no echo back)
  let ready = false, pushing = false, lastLocal = 0, pushTimer = null;

  // ---- the LIVE chip ----
  const chip = document.createElement('div');
  chip.style.cssText = 'position:fixed;top:calc(8px + env(safe-area-inset-top,0px));left:50%;transform:translateX(-50%);z-index:99990;padding:5px 11px;border-radius:20px;font:800 10.5px/1 system-ui,sans-serif;letter-spacing:.16em;color:#fff;background:rgba(0,0,0,.7);border:1px solid rgba(255,255,255,.25);pointer-events:none';
  const setChip = (on, text) => { chip.innerHTML = `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:-1px;background:${on ? '#3dff8a' : '#ff5a5a'};box-shadow:0 0 8px ${on ? '#3dff8a' : '#ff5a5a'}"></span>${text}`; };
  setChip(false, 'CONNECTING TO THE BOX'); document.body.append(chip);

  const take = () => rooms.map(r => ({ coord: r.coord, playing: !!r.playing, vol: r.vol, muted: !!r.muted, source: r.source, track: r.track }));
  const liveSrc = i => 'live' + i;
  const isLive = s => typeof s === 'string' && s.startsWith('live');

  // ---- the real house replaces the sample house ----
  async function boot() {
    const st = await api('/status');
    const list = st.house.groups.flatMap(g => g.rooms);
    if (!list.length) { setChip(false, 'NO SPEAKERS FOUND'); return; }
    const n = Math.min(list.length, PALETTE.length);
    real = list.slice(0, n).map(r => r.name);
    roomPal = real.map((_, i) => i);
    names = real.slice();
    shorts = [];
    hasTV = list.slice(0, n).map(r => TV_MODELS.test(r.model || ''));
    devices = list.slice(0, n).map(r => [r.model || 'Sonos']);
    zones = []; portable = null; ace = null; hush = null; lastResume = '';
    icTargets = ALL(); freshState(); buildStrip(); fitRooms();
    try { if (typeof closeSetup === 'function' && $('setup').classList.contains('open')) closeSetup(); } catch {}
    await pull();
    ready = true;
    setChip(true, `LIVE · ${real.length} ROOMS`);
    log(`Live: connected to the box, ${real.length} rooms`);
  }

  // ---- speakers → panel ----
  async function pull() {
    const groups = await api('/rooms');
    const seen = new Set();
    groups.forEach(g => {
      const ci = real.indexOf(g.coordinator); if (ci < 0) return;
      const now = g.now || {}, tv = (now.uri || '').includes('htastream');
      g.rooms.forEach(r => { const k = real.indexOf(r.name); if (k < 0) return; seen.add(k); rooms[k].coord = ci; if (r.volume != null) rooms[k].vol = r.volume; });
      const L = rooms[ci];
      L.playing = g.state === 'PLAYING' || g.state === 'TRANSITIONING';
      if (tv) { L.source = 'tv'; L.track = 0; }
      else if (now.title) {
        SOURCES[liveSrc(ci)] = { label: now.album ? `${now.album}` : 'My Music', tracks: [now.artist ? `${now.title} · ${now.artist}` : now.title, 'Next song', 'Previous song'] };
        L.source = liveSrc(ci); L.track = 0;
      }
    });
    rooms.forEach((r, k) => { if (!seen.has(k)) r.coord = k; });   // a room the box didn't report stands alone
    snap = take();
    applying = true; try { origRender(); } finally { applying = false; }
  }

  // ---- panel → speakers ----
  async function push() {
    if (!ready || !snap) return;
    const now = take(), prev = snap; snap = now;
    const ops = [];
    // 1. groups: rooms that now stand alone, then rooms that joined someone
    now.forEach((b, k) => { if (b.coord !== prev[k].coord && b.coord === k) ops.push(['leave', k]); });
    now.forEach((b, k) => { if (b.coord !== prev[k].coord && b.coord !== k) ops.push(['join', k, b.coord]); });
    // 2. what each group plays
    now.forEach((b, i) => {
      if (b.coord !== i) return;
      const a = prev[i];
      if (b.playing && b.source !== a.source) {
        if (b.source === 'tv') ops.push(['tv', i]);
        else if (!isLive(b.source)) ops.push(['music', i, b.source]);
        else ops.push(['play', i]);
      } else if (b.playing !== a.playing) ops.push([b.playing ? 'play' : 'pause', i]);
      else if (b.playing && b.track !== a.track && b.source === a.source) {
        const n = SOURCES[b.source] ? SOURCES[b.source].tracks.length : 3;
        ops.push([(b.track - a.track + n) % n === 1 ? 'next' : 'prev', i]);
      }
    });
    // 3. volume and mute per room
    now.forEach((b, k) => {
      if (b.vol !== prev[k].vol) ops.push(['volume', k, b.vol]);
      if (b.muted !== prev[k].muted) ops.push(['mute', k, b.muted]);
    });
    if (!ops.length) return;
    pushing = true; lastLocal = Date.now();
    try {
      for (const [op, k, v] of ops) {
        const room = enc(real[k]);
        if (op === 'leave') await api(`/rooms/${room}/leave`, {});
        else if (op === 'join') await api(`/rooms/${room}/join`, { to: real[v] });
        else if (op === 'tv') await api(`/rooms/${room}/tv`, {});
        else if (op === 'music') await api(`/rooms/${room}/library`, { shuffle: true });
        else if (op === 'volume') await api(`/rooms/${room}/volume`, { volume: v });
        else if (op === 'mute') await api(`/rooms/${room}/mute`, { mute: v });
        else await api(`/rooms/${room}/${op}`, {});
      }
    } catch (e) { toast(e.message); }
    finally { pushing = false; setTimeout(() => pull().catch(() => {}), 1200); }
  }

  // ---- hooks into the panel ----
  const origRender = window.render;
  window.render = function () {
    origRender.apply(this, arguments);
    if (applying || !ready) return;
    clearTimeout(pushTimer); pushTimer = setTimeout(push, 250);   // a burst of taps becomes one trip to the speakers
  };
  // Scenes run on the box itself (real music from the drive/NAS, TV, night sound), not as a pile of small changes
  const origScene = window.applyScene;
  window.applyScene = function (id) {
    let r; applying = true;
    try { r = origScene(id); } finally { applying = false; }
    if (r === false || !ready) return r;
    snap = take(); lastLocal = Date.now();
    api('/scene/' + enc(id), { room: real[cur] })
      .then(x => { log(`Live: ${x.scene}: ${x.done.join('; ')}`); if (x.warnings && x.warnings.length) { x.warnings.forEach(w => log(`Check: ${w}`)); toast(x.warnings.join(' ')); } })
      .catch(e => toast(e.message))
      .finally(() => setTimeout(() => pull().catch(() => {}), 1500));
    return r;
  };

  // keep up with the house: the Sonos app, Claude or a wall keypad may change things too
  setInterval(() => {
    if (!ready || pushing || document.hidden || Date.now() - lastLocal < 3000) return;
    pull().then(() => setChip(true, `LIVE · ${real.length} ROOMS`)).catch(() => setChip(false, 'BOX OFFLINE'));
  }, 4000);

  const start = () => boot().catch(e => { setChip(false, 'BOX NOT REACHABLE'); console.warn(e); setTimeout(start, 5000); });
  start();
})();
