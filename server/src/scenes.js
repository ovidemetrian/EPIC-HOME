// EPIC HOME Server: scenes, the fix-it doctor, and installer mode.

// Same scene names as the EPIC HOME panel. Sound side only; lights come later.
export const DEFAULT_SCENES = {
  morning:   { label: 'Morning',   rooms: 'current', source: { library: { shuffle: true, genre: '' } }, volume: 20, fadeSeconds: 30 },
  dinner:    { label: 'Dinner',    rooms: 'current', source: { library: { shuffle: true, genre: 'jazz' } }, volume: 28 },
  cinema:    { label: 'Cinema',    rooms: 'current', source: 'tv', volume: 45, nightAfter: '22:00', speech: true, muteOthers: true },
  party:     { label: 'Party',     rooms: 'all', group: true, source: { library: { shuffle: true } }, volume: 55 },
  relax:     { label: 'Relax',     rooms: 'current', source: { library: { shuffle: true, genre: 'chill' } }, volume: 22 },
  goodnight: { label: 'Goodnight', rooms: 'all', source: 'stop', fadeSeconds: 15, confirm: true },
};

export async function runScene({ house, library, baseUrl, scene, id, room, log }) {
  if (!scene) throw new Error(`No scene called "${id}".`);
  await house.refresh();
  const all = [...house.players.values()];
  let targets;
  if (scene.rooms === 'all') targets = all;
  else if (scene.rooms === 'current') {
    const p = room && house.room(room);
    if (!p) throw new Error(`Scene "${scene.label}" needs a room.`);
    targets = [p];
  } else targets = scene.rooms.map(n => house.room(n)).filter(Boolean);
  if (!targets.length) throw new Error('None of the scene\'s rooms are on the network.');

  const done = [];
  // 1. Goodnight / stop
  if (scene.source === 'stop') {
    await Promise.all(targets.map(async p => { if (scene.fadeSeconds) await p.fadeTo(0, scene.fadeSeconds * 1000); await p.pause(); }));
    done.push(`stopped ${names(targets)}`);
    return { scene: scene.label, done };
  }

  // 2. Grouping
  let lead = targets[0];
  if (scene.group && targets.length > 1) {
    const playing = await firstPlaying(targets);
    lead = playing || targets[0];
    await lead.leave().catch(() => {});
    for (const p of targets) if (p !== lead) await p.join(lead.uuid);
    done.push(`grouped ${names(targets)}`);
  } else if (targets.length === 1) {
    lead = house.coordinatorOf(targets[0]);
  }

  // 3. Mute everything else (cinema)
  if (scene.muteOthers) {
    const others = all.filter(p => !targets.includes(p) && house.coordinatorOf(p) !== lead);
    await Promise.all(others.map(p => p.pause()));
    if (others.length) done.push(`paused ${names(others)}`);
  }

  // 4. Source
  if (scene.source === 'tv') {
    await lead.tv(); await lead.play().catch(() => {});
    const late = scene.nightAfter && nowHHMM() >= scene.nightAfter;
    await lead.nightMode(!!late).catch(() => {});
    if (scene.speech != null) await lead.speech(!!scene.speech).catch(() => {});
    done.push(`TV sound in ${lead.name}${late ? ', night sound on' : ''}${scene.speech ? ', speech enhancement on' : ''}`);
  } else if (scene.source?.library) {
    const L = scene.source.library;
    let tracks = L.album ? (library.album(L.album)?.tracks || []).map(i => library.get(i)) : library.shuffle(L.count || 50, L.genre ? t => t.genre.toLowerCase().includes(L.genre.toLowerCase()) : null);
    if (!tracks.length && L.genre) tracks = library.shuffle(L.count || 50); // no jazz on the drive? play anything rather than nothing
    if (!tracks.length) throw new Error('The music library is empty or the drive/NAS is offline.');
    if (scene.fadeSeconds) await lead.setVolume(0).catch(() => {});
    await lead.playTracks(tracks.map(t => trackForSonos(t, baseUrl)));
    done.push(`playing ${tracks.length} tracks from the library in ${lead.name}${L.genre ? ` (${L.genre})` : ''}`);
  }

  // 5. Volume
  if (scene.volume != null) {
    const groupSize = house.groupOf(lead)?.members.length || 1;
    if (scene.fadeSeconds) await lead.fadeTo(scene.volume, scene.fadeSeconds * 1000);
    else if (scene.group && targets.length > 1) await Promise.all(targets.map(p => p.setVolume(scene.volume)));
    else if (groupSize > 1) await lead.setGroupVolume(scene.volume);
    else await lead.setVolume(scene.volume);
    done.push(`volume ${scene.volume}`);
  }
  if (scene.sleepMinutes) { await lead.sleep(scene.sleepMinutes); done.push(`sleep timer ${scene.sleepMinutes} min`); }
  await house.refresh().catch(() => {});   // the house changed shape: remember it
  log?.(`scene ${scene.label}: ${done.join('; ')}`);
  return { scene: scene.label, done };
}

export function trackForSonos(t, baseUrl) {
  const ext = t.file.slice(t.file.lastIndexOf('.')).toLowerCase();
  return { id: t.id, title: t.title, artist: t.artist, album: t.album, mime: t.mime,
    url: `${baseUrl}/media/${t.id}${ext}`, art: t.hasArt ? `${baseUrl}/art/${t.id}` : null };
}

// ---- Fix-it: what's wrong in the house, in plain words, and what can be repaired automatically ----
export async function doctor({ house, library, config, repair = false, log }) {
  const issues = []; const fixed = [];
  try { await house.refresh(); }
  catch (e) { return { ok: false, issues: [{ kind: 'network', text: 'No Sonos player is answering. Check the router or that the server is on the same network as the speakers.' }], fixed }; }

  const present = new Set([...house.players.values()].map(p => p.name.toLowerCase()));
  for (const name of config.house?.rooms || []) {
    if (!present.has(name.toLowerCase())) issues.push({ kind: 'offline', room: name, text: `${name} is not on the network (power, Wi-Fi or a moved speaker).`, repairable: false });
  }

  for (const zone of config.house?.zones || []) {
    const ps = zone.map(n => house.room(n)).filter(Boolean);
    if (ps.length < 2) continue;
    const coords = new Set(ps.map(p => house.coordinatorOf(p).uuid));
    if (coords.size > 1) {
      issues.push({ kind: 'split', zone, text: `${zone.join(' + ')} should play together but are split.`, repairable: true });
      if (repair) {
        const lead = (await firstPlaying(ps)) || ps[0];
        for (const p of ps) if (p !== lead && house.coordinatorOf(p) !== lead) await p.join(lead.uuid).catch(e => log?.(e.message));
        fixed.push(`Regrouped ${zone.join(' + ')}`);
      }
    }
  }

  for (const p of library.problems) issues.push({ kind: 'library', text: p, repairable: false });
  if (repair && fixed.length) await house.refresh().catch(() => {});
  return { ok: issues.length === 0, issues, fixed, checked: new Date().toISOString() };
}

// ---- Installer mode: learn the house as it is today and save it as "how it should be" ----
export async function learnHouse({ house, config }) {
  await house.refresh();
  const rooms = [...house.players.values()].map(p => p.name).sort();
  const zones = house.groups.filter(g => g.members.length > 1).map(g => g.members.map(m => m.name));
  config.house = { rooms, zones, learned: new Date().toISOString() };
  config.sonosHosts = [...new Set([...(config.sonosHosts || []), ...[...house.players.values()].slice(0, 2).map(p => p.host)])];
  return { rooms, zones, models: [...house.players.values()].map(p => ({ room: p.name, model: p.model, ip: p.host })) };
}

async function firstPlaying(ps) {
  for (const p of ps) { try { if ((await p.state()) === 'PLAYING') return p; } catch {} }
  return null;
}
const names = ps => ps.map(p => p.name).join(', ');
const nowHHMM = () => new Date().toTimeString().slice(0, 5);
