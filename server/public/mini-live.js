/* Möbius Bar Mini Player · PLAY ON
   Loaded by the EPIC HOME box after the Mini Player's own script (only when the box serves it, at /mini/).
   Pick a room and the song playing on the phone goes to that room's speakers. The phone goes silent and keeps
   the waves, the lights and the timeline running in step: the phone is the remote and the show screen.
   Play, pause, next, previous and dragging the cover along the timeline all follow to the room. */
(() => {
  const TOKEN = (() => { try { return localStorage.getItem('epicToken') || ''; } catch { return ''; } })();
  const H = (extra = {}) => ({ ...(TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {}), ...extra });
  const api = async (p, body) => {
    const r = await fetch('/api' + p, { method: body ? 'POST' : 'GET', headers: H({ 'Content-Type': 'application/json' }), body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'The box said no (' + r.status + ')'); return j;
  };
  const enc = encodeURIComponent;
  const KEY = 'mobius-mini.playOn';
  let target = null, rooms = [], hold = 0, seekTimer = null, sending = false;
  try { target = localStorage.getItem(KEY) || null; } catch {}

  // ---- the PLAY ON chip: frosted white, like the player's own buttons ----
  const css = document.createElement('style');
  css.textContent = `
  .po-chip{position:fixed;top:calc(10px + env(safe-area-inset-top,0px));left:50%;transform:translateX(-50%);z-index:9000;display:flex;align-items:center;gap:7px;
    padding:7px 14px;border-radius:22px;border:1px solid rgba(255,255,255,.5);background:rgba(255,255,255,.14);color:#fff;cursor:pointer;
    -webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);box-shadow:0 0 14px rgba(255,255,255,.22);font:800 11px/1 system-ui,sans-serif;letter-spacing:.16em;white-space:nowrap}
  .po-chip i{width:8px;height:8px;border-radius:50%;background:#fff;box-shadow:0 0 8px #fff;flex:none}
  .po-chip.room i{background:#3dff8a;box-shadow:0 0 10px #3dff8a}
  .po-chip.busy i{animation:po-b .8s ease-in-out infinite alternate}
  @keyframes po-b{to{opacity:.2}}
  .po-sheet{position:fixed;inset:0;z-index:9001;background:rgba(0,0,0,.62);display:none;align-items:center;justify-content:center;padding:20px}
  .po-sheet.on{display:flex}
  .po-box{width:min(340px,100%);border-radius:20px;border:1px solid rgba(255,255,255,.35);background:rgba(20,20,30,.72);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);padding:16px}
  .po-box h3{margin:0 0 12px;font:800 12px/1 system-ui,sans-serif;letter-spacing:.24em;color:rgba(255,255,255,.8);text-align:center}
  .po-box button{display:block;width:100%;margin:8px 0 0;padding:14px;border-radius:14px;border:1px solid rgba(255,255,255,.45);background:rgba(255,255,255,.12);color:#fff;
    font:800 13px/1 system-ui,sans-serif;letter-spacing:.14em;cursor:pointer;text-align:left}
  .po-box button.on{border-color:#fff;background:rgba(255,255,255,.24);box-shadow:0 0 16px rgba(255,255,255,.45)}
  .po-box small{display:block;margin-top:5px;font:600 11px/1.2 system-ui,sans-serif;letter-spacing:.04em;color:rgba(255,255,255,.65)}
  .po-note{margin-top:12px;font:600 11.5px/1.35 system-ui,sans-serif;color:rgba(255,255,255,.7);text-align:center}`;
  document.head.append(css);
  const chip = document.createElement('button'); chip.className = 'po-chip'; chip.type = 'button';
  const sheet = document.createElement('div'); sheet.className = 'po-sheet';
  sheet.innerHTML = '<div class="po-box" role="dialog" aria-label="Play on"><h3>PLAY ON</h3><div class="po-list"></div><div class="po-note">In a room, the phone stays silent and keeps the show.</div></div>';
  document.body.append(chip, sheet);
  const say = (text, busy) => { chip.innerHTML = '<i></i>' + text; chip.classList.toggle('room', !!target); chip.classList.toggle('busy', !!busy); };
  const label = () => 'PLAY ON · ' + (target ? target.toUpperCase() : 'THIS PHONE');
  say(label());
  chip.addEventListener('click', openSheet);
  sheet.addEventListener('click', e => { if (e.target === sheet) sheet.classList.remove('on'); });

  async function openSheet() {
    try { const st = await api('/status'); rooms = st.house.groups.map(g => ({ name: g.rooms[0].name, all: g.rooms.map(r => r.name) })); }
    catch { rooms = []; }
    const list = sheet.querySelector('.po-list'); list.innerHTML = '';
    const add = (name, sub, value) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = (target || null) === value ? 'on' : '';
      b.innerHTML = name + (sub ? '<small></small>' : ''); if (sub) b.querySelector('small').textContent = sub;
      b.addEventListener('click', () => { sheet.classList.remove('on'); choose(value); }); list.append(b);
    };
    add('THIS PHONE', 'Sound from the phone', null);
    rooms.forEach(r => add(r.name.toUpperCase(), r.all.length > 1 ? 'Plays with ' + r.all.slice(1).join(', ') : 'Sonos', r.name));
    if (!rooms.length) { const n = document.createElement('div'); n.className = 'po-note'; n.textContent = 'No speakers answered. Is the box on the same network?'; list.append(n); }
    sheet.classList.add('on');
  }

  // ---- the phone's own sound: off in a room, on for the phone. The waves keep measuring either way. ----
  function audible(on) {
    try { graph(); } catch {}
    if (typeof an !== 'undefined' && an && actx) { try { on ? an.connect(actx.destination) : an.disconnect(actx.destination); } catch {} player.muted = false; }
    else player.muted = !on;
  }

  async function choose(value) {
    const prev = target, pos = player.currentTime || 0, wasPlaying = !player.paused;
    target = value; try { value ? localStorage.setItem(KEY, value) : localStorage.removeItem(KEY); } catch {}
    if (prev && prev !== value) api(`/rooms/${enc(prev)}/pause`, {}).catch(() => {});
    audible(!target);
    say(label());
    if (target && cur >= 0 && songs[cur] && wasPlaying) await send(pos);
  }

  // Send the current song to the room and start both together. The phone waits silently until the room has it.
  async function send(from = 0) {
    const s = songs[cur]; if (!s || !target) return;
    const mine = cur; sending = true;
    hold = Date.now() + 1e9; player.pause();
    try {
      if (!s.boxId) {
        say('SENDING TO ' + target.toUpperCase(), true);
        const name = (s.blob && s.blob.name) || (s.title || 'song') + extFor(s.blob && s.blob.type);
        const r = await fetch('/api/upload?name=' + enc(name), { method: 'POST', headers: H({ 'Content-Type': (s.blob && s.blob.type) || 'application/octet-stream' }), body: s.blob });
        const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'The box could not take the song');
        s.boxId = j.id;
      }
      if (cur !== mine || !target) return;   // the person moved on while it was sending
      say('STARTING IN ' + target.toUpperCase(), true);
      await api(`/rooms/${enc(target)}/library`, { tracks: [s.boxId] });
      if (from > 1) await api(`/rooms/${enc(target)}/seek`, { seconds: from }).catch(() => {});
      audible(false);
      player.currentTime = from;
      await player.play().catch(() => {});
      s.sentTo = target; say(label());
    } catch (e) {
      say(label()); flash(e.message);
    } finally { sending = false; hold = Date.now() + 900; }
  }
  const extFor = t => /flac/.test(t || '') ? '.flac' : /mp4|m4a|aac/.test(t || '') ? '.m4a' : /wav/.test(t || '') ? '.wav' : /ogg/.test(t || '') ? '.ogg' : '.mp3';
  function flash(text) { say('⚠ ' + text.toUpperCase().slice(0, 60)); setTimeout(() => say(label()), 5000); }

  // ---- hooks: every new song goes to the room; play, pause and the timeline follow ----
  const origPlay = window.play;
  window.play = function (i) {
    hold = Date.now() + 1500;
    origPlay(i);
    if (target) { audible(false); send(0); }
  };
  player.addEventListener('play', () => {
    if (!target || sending || Date.now() < hold) return;
    const s = songs[cur];
    if (s && s.sentTo !== target) { send(player.currentTime || 0); return; }   // this room doesn't have this song yet
    api(`/rooms/${enc(target)}/play`, {}).catch(e => flash(e.message));
  });
  player.addEventListener('pause', () => { if (!target || sending || Date.now() < hold || player.ended) return; api(`/rooms/${enc(target)}/pause`, {}).catch(() => {}); });
  player.addEventListener('seeked', () => {
    if (!target || sending || Date.now() < hold) return;
    clearTimeout(seekTimer); seekTimer = setTimeout(() => api(`/rooms/${enc(target)}/seek`, { seconds: player.currentTime }).catch(() => {}), 300);
  });
  // ---- THE NAS: the box's library (NAS + hard drive) inside the player's own song list ----
  // An album or a search loads into the list like phone songs: same timeline, next/previous, cover and waves.
  // On THIS PHONE it streams from the box; in a room the room plays it straight from the NAS, nothing is copied.
  let phoneSongs = null, nasTitle = '';
  const head = document.querySelector('.page[aria-label="Songs"] .head');
  const nasBtn = document.createElement('button'); nasBtn.type = 'button'; nasBtn.className = 'tog nas';
  nasBtn.style.cssText = '--t:#a81d36;--b:#74091c;--d:#470410;--e:#2a0209';
  nasBtn.textContent = '🗄 NAS';
  if (head) {
    head.append(nasBtn);
    nasBtn.addEventListener('pointerdown', () => nasBtn.classList.add('down'));
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => nasBtn.addEventListener(ev, () => nasBtn.classList.remove('down')));
  }
  const nasCss = document.createElement('style');
  nasCss.textContent = `
  .nas-box{width:min(380px,100%);max-height:86vh;display:flex;flex-direction:column}
  .nas-box input{width:100%;box-sizing:border-box;margin:0 0 8px;padding:12px;border-radius:12px;border:1px solid rgba(255,255,255,.45);background:rgba(0,0,0,.35);color:#fff;font:600 14px system-ui,sans-serif}
  .nas-list{overflow:auto;-webkit-overflow-scrolling:touch;margin:0 -4px;padding:0 4px}
  .po-box .nas-row{display:flex;align-items:center;gap:10px;width:100%;margin:6px 0 0;padding:8px;border-radius:12px;border:1px solid rgba(255,255,255,.3);background:rgba(255,255,255,.08);color:#fff;text-align:left;cursor:pointer;font:700 13px/1.25 system-ui,sans-serif}
  .nas-row img,.nas-row span.ph{display:block;flex:none;width:44px;height:44px;border-radius:8px;object-fit:cover;background:linear-gradient(135deg,#74091c,#d97a06 50%,#0d2a78)}
  .nas-row small{display:block;margin-top:3px;font-weight:600;font-size:11px;color:rgba(255,255,255,.65)}`;
  document.head.append(nasCss);
  const nasSheet = document.createElement('div'); nasSheet.className = 'po-sheet';
  nasSheet.innerHTML = '<div class="po-box nas-box" role="dialog" aria-label="The NAS"><h3>THE NAS</h3><input type="search" placeholder="Search songs, artists, albums" aria-label="Search the NAS"><div class="nas-list"></div></div>';
  document.body.append(nasSheet);
  nasSheet.addEventListener('click', e => { if (e.target === nasSheet) nasSheet.classList.remove('on'); });
  const nasList = nasSheet.querySelector('.nas-list'), nasQ = nasSheet.querySelector('input');
  const note = t => { const n = document.createElement('div'); n.className = 'po-note'; n.textContent = t; return n; };
  const row = (pic, title, sub, onTap) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'nas-row';
    b.innerHTML = (pic ? '<img alt="" loading="lazy">' : '<span class="ph"></span>') + '<div><span class="tt2"></span><small></small></div>';
    if (pic) b.querySelector('img').src = pic;
    b.querySelector('.tt2').textContent = title; b.querySelector('small').textContent = sub;
    b.addEventListener('click', onTap); return b;
  };
  let albums = null;
  async function openNas() {
    if (phoneSongs) { backToPhone(); return; }   // the button reads PHONE while the NAS list is showing
    nasSheet.classList.add('on'); nasQ.value = '';
    nasList.replaceChildren(note('Reading the NAS…'));
    try { albums = await api('/library/albums'); showAlbums(); }
    catch (e) { nasList.replaceChildren(note('The box did not answer: ' + e.message)); }
  }
  function showAlbums() {
    if (!albums.length) { nasList.replaceChildren(note('No music on the box yet. On the box page, FIX-IT → Music folders: add the NAS folder.')); return; }
    nasList.replaceChildren(...albums.map(a => row(a.art ? '/art/' + a.art : null, a.album, a.artist + ' · ' + a.tracks + (a.tracks === 1 ? ' song' : ' songs'),
      async () => { try { const full = await api('/library/album/' + a.id); load(full.tracks, a.album); } catch (e) { flash(e.message); } })));
  }
  let qTimer;
  nasQ.addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(async () => {
    const q = nasQ.value.trim(); if (!q) { if (albums) showAlbums(); return; }
    try {
      const hits = await api('/library/search?q=' + enc(q));
      nasList.replaceChildren(...(hits.length ? [row(null, 'Play all ' + hits.length + ' results', '“' + q + '”', () => load(hits, q))] : [note('Nothing on the NAS matches “' + q + '”.')]),
        ...hits.map((t, i) => row(t.art, t.title, [t.artist, t.album].filter(Boolean).join(' · '), () => load(hits, q, i))));
    } catch (e) { nasList.replaceChildren(note(e.message)); }
  }, 250); });

  function load(tracks, title, start = 0) {
    nasSheet.classList.remove('on');
    if (!tracks.length) return;
    if (!phoneSongs) phoneSongs = songs;
    nasTitle = title;
    songs = tracks.map(t => {
      const pic = t.art ? Object.assign(new Image(), { src: t.art }) : null;
      return { id: 'nas-' + t.id, title: t.title, artist: t.artist || '', album: t.album || '', year: '', blob: null, url: t.url,
        art: t.art ? { type: 'image/jpeg' } : null, artUrl: t.art || null, artPic: pic, boxId: t.id, nas: true };
    });
    cur = -1; nasBtn.textContent = '📱 PHONE';
    render();
    play(start);
  }
  function backToPhone() {
    if (!phoneSongs) return;
    if (target) api(`/rooms/${enc(target)}/pause`, {}).catch(() => {});
    hold = Date.now() + 1500; player.pause(); player.removeAttribute('src'); player.load();
    songs = phoneSongs; phoneSongs = null; cur = -1; nasBtn.textContent = '🗄 NAS';
    render();
  }
  nasBtn.addEventListener('click', openNas);
  // the list's footer says where the songs come from; adding phone songs goes back to the phone list first
  const origRender = window.render;
  window.render = function () {
    origRender.apply(this, arguments);
    if (phoneSongs) { const c = document.querySelector('.count'); if (c) c.textContent = songs.length + (songs.length === 1 ? ' song' : ' songs') + ' from the NAS · ' + nasTitle; }
  };
  const origAdd = window.addFiles;
  window.addFiles = function (files) { if (phoneSongs) backToPhone(); return origAdd(files); };

  if (target) audible(false);
})();
