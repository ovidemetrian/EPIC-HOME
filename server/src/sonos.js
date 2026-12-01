// EPIC HOME Server: Sonos control over the local network (UPnP/SOAP on port 1400).
// No cloud, no developer keys. Works with the internet down.
import dgram from 'node:dgram';

const SVC = {
  av:    { path: '/MediaRenderer/AVTransport/Control',            urn: 'urn:schemas-upnp-org:service:AVTransport:1' },
  rc:    { path: '/MediaRenderer/RenderingControl/Control',       urn: 'urn:schemas-upnp-org:service:RenderingControl:1' },
  grc:   { path: '/MediaRenderer/GroupRenderingControl/Control',  urn: 'urn:schemas-upnp-org:service:GroupRenderingControl:1' },
  topo:  { path: '/ZoneGroupTopology/Control',                    urn: 'urn:schemas-upnp-org:service:ZoneGroupTopology:1' },
};

export const xmlEsc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const xmlUnesc = s => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const tag = (xml, name) => { const m = new RegExp(`<(?:\\w+:)?${name}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(xml); return m ? m[1] : null; };
const attrs = s => Object.fromEntries([...s.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], xmlUnesc(m[2])]));

export async function soap(host, svc, action, args = {}, { timeout = 4000, port = 1400 } = {}) {
  const s = SVC[svc];
  const body = Object.entries(args).map(([k, v]) => `<${k}>${xmlEsc(v)}</${k}>`).join('');
  const env = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${s.urn}">${body}</u:${action}></s:Body></s:Envelope>`;
  const res = await fetch(`http://${host}:${port}${s.path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${s.urn}#${action}"` },
    body: env,
    signal: AbortSignal.timeout(timeout),
  });
  const text = await res.text();
  if (!res.ok) {
    const code = tag(text, 'errorCode');
    throw new Error(`${action} on ${host} failed (HTTP ${res.status}${code ? `, UPnP ${code}` : ''})`);
  }
  return text;
}

// SSDP: ask the network who is a Sonos player. Returns a list of IPs.
export function discover({ timeout = 3000, iface } = {}) {
  return new Promise(resolve => {
    const found = new Set();
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const msg = Buffer.from(['M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 1',
      'ST: urn:schemas-upnp-org:device:ZonePlayer:1', '', ''].join('\r\n'));
    sock.on('message', (buf, rinfo) => { if (/Sonos/i.test(buf.toString()) || /ZonePlayer/i.test(buf.toString())) found.add(rinfo.address); });
    sock.on('error', () => { try { sock.close(); } catch {} resolve([...found]); });
    sock.bind(0, iface, () => {
      try { if (iface) sock.setMulticastInterface(iface); } catch {}
      for (let i = 0; i < 3; i++) setTimeout(() => sock.send(msg, 1900, '239.255.255.250', () => {}), i * 400);
    });
    setTimeout(() => { try { sock.close(); } catch {} resolve([...found]); }, timeout);
  });
}

// Read the whole house layout from any one player: groups, coordinators, room names, IPs.
export async function topology(host, opts) {
  const xml = await soap(host, 'topo', 'GetZoneGroupState', {}, opts);
  const state = xmlUnesc(tag(xml, 'ZoneGroupState') || '');
  const groups = [];
  for (const g of state.matchAll(/<ZoneGroup\s([^>]*)>([\s\S]*?)<\/ZoneGroup>/g)) {
    const ga = attrs(g[1]);
    const members = [];
    for (const m of g[2].matchAll(/<ZoneGroupMember\s([^>]*?)\/?>/g)) {
      const a = attrs(m[1]);
      if (a.Invisible === '1') continue; // bonded surrounds/sub: part of their room, not a room
      const url = /^http:\/\/([^:/]+):(\d+)/.exec(a.Location || '');
      members.push({ uuid: a.UUID, name: a.ZoneName, host: url ? url[1] : null, port: url ? +url[2] : 1400,
        model: a.ModelName || null, homeTheater: /HTSatChanMapSet/.test(m[1]) || a.HTSatChanMapSet != null });
    }
    if (!members.length) continue;
    groups.push({ id: ga.ID, coordinator: ga.Coordinator, members });
  }
  return groups;
}

// ---- One player ----
export class Player {
  constructor({ uuid, name, host, port = 1400 }) { Object.assign(this, { uuid, name, host, port }); }
  call(svc, action, args) { return soap(this.host, svc, action, args, { port: this.port }); }

  play()  { return this.call('av', 'Play', { InstanceID: 0, Speed: 1 }); }
  pause() { return this.call('av', 'Pause', { InstanceID: 0 }).catch(() => {}); } // pausing an idle room is not an error
  stop()  { return this.call('av', 'Stop', { InstanceID: 0 }).catch(() => {}); }
  next()  { return this.call('av', 'Next', { InstanceID: 0 }); }
  prev()  { return this.call('av', 'Previous', { InstanceID: 0 }); }

  seek(seconds) {
    const t = Math.max(0, Math.round(+seconds || 0));
    const hms = [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map((n, i) => i ? String(n).padStart(2, '0') : String(n)).join(':');
    return this.call('av', 'Seek', { InstanceID: 0, Unit: 'REL_TIME', Target: hms });
  }
  async state() { return tag(await this.call('av', 'GetTransportInfo', { InstanceID: 0 }), 'CurrentTransportState'); }
  async volume() { return +tag(await this.call('rc', 'GetVolume', { InstanceID: 0, Channel: 'Master' }), 'CurrentVolume'); }
  setVolume(v) { return this.call('rc', 'SetVolume', { InstanceID: 0, Channel: 'Master', DesiredVolume: clamp(v) }); }
  setMute(on) { return this.call('rc', 'SetMute', { InstanceID: 0, Channel: 'Master', DesiredMute: on ? 1 : 0 }); }
  setGroupVolume(v) { return this.call('grc', 'SetGroupVolume', { InstanceID: 0, DesiredVolume: clamp(v) }); }

  async nowPlaying() {
    const x = await this.call('av', 'GetPositionInfo', { InstanceID: 0 });
    const meta = xmlUnesc(tag(x, 'TrackMetaData') || '');
    return { uri: tag(x, 'TrackURI'), title: xmlUnesc(tag(meta, 'title') || ''), artist: xmlUnesc(tag(meta, 'creator') || ''),
      album: xmlUnesc(tag(meta, 'album') || ''), position: tag(x, 'RelTime'), duration: tag(x, 'TrackDuration') };
  }

  // Grouping
  join(coordinatorUuid) { return this.call('av', 'SetAVTransportURI', { InstanceID: 0, CurrentURI: `x-rincon:${coordinatorUuid}`, CurrentURIMetaData: '' }); }
  leave() { return this.call('av', 'BecomeCoordinatorOfStandaloneGroup', { InstanceID: 0 }); }

  // Home theater
  tv() { return this.call('av', 'SetAVTransportURI', { InstanceID: 0, CurrentURI: `x-sonos-htastream:${this.uuid}:spdif`, CurrentURIMetaData: '' }); }
  nightMode(on) { return this.call('rc', 'SetEQ', { InstanceID: 0, EQType: 'NightMode', DesiredValue: on ? 1 : 0 }); }
  speech(on)    { return this.call('rc', 'SetEQ', { InstanceID: 0, EQType: 'DialogLevel', DesiredValue: on ? 1 : 0 }); }
  sleep(minutes) {
    const d = minutes ? `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00` : '';
    return this.call('av', 'ConfigureSleepTimer', { InstanceID: 0, NewSleepTimerDuration: d });
  }

  // Local music: replace the queue with these tracks and start at the first one.
  async playTracks(tracks, startAt = 0) {
    await this.call('av', 'RemoveAllTracksFromQueue', { InstanceID: 0 });
    for (const t of tracks) {
      await this.call('av', 'AddURIToQueue', { InstanceID: 0, EnqueuedURI: t.url, EnqueuedURIMetaData: didl(t), DesiredFirstTrackNumberEnqueued: 0, EnqueueAsNext: 0 });
    }
    await this.call('av', 'SetAVTransportURI', { InstanceID: 0, CurrentURI: `x-rincon-queue:${this.uuid}#0`, CurrentURIMetaData: '' });
    if (startAt > 0) await this.call('av', 'Seek', { InstanceID: 0, Unit: 'TRACK_NR', Target: startAt + 1 });
    return this.play();
  }

  async fadeTo(target, ms = 4000) {
    const from = await this.volume().catch(() => target);
    const steps = Math.max(1, Math.round(ms / 250));
    for (let i = 1; i <= steps; i++) {
      await this.setVolume(Math.round(from + (target - from) * i / steps)).catch(() => {});
      await new Promise(r => setTimeout(r, ms / steps));
    }
  }
}

const clamp = v => Math.max(0, Math.min(100, Math.round(+v || 0)));

export function didl(t) {
  const mime = t.mime || 'audio/mpeg';
  return `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">`
    + `<item id="epic-${xmlEsc(t.id)}" parentID="epic" restricted="true"><dc:title>${xmlEsc(t.title)}</dc:title><dc:creator>${xmlEsc(t.artist)}</dc:creator>`
    + `<upnp:album>${xmlEsc(t.album)}</upnp:album>${t.art ? `<upnp:albumArtURI>${xmlEsc(t.art)}</upnp:albumArtURI>` : ''}`
    + `<upnp:class>object.item.audioItem.musicTrack</upnp:class><res protocolInfo="http-get:*:${mime}:*">${xmlEsc(t.url)}</res></item></DIDL-Lite>`;
}

// ---- The whole house ----
export class House {
  constructor({ seeds = [], iface, log = () => {} } = {}) {
    this.seeds = seeds; this.iface = iface; this.log = log;
    this.groups = []; this.players = new Map(); this.updated = null; this.known = new Map();
  }
  async refresh() {
    let hosts = [...this.seeds];
    if (!hosts.length || !this.players.size) hosts = [...new Set([...hosts, ...await discover({ iface: this.iface })])];
    hosts = [...new Set([...hosts, ...[...this.players.values()].map(p => p.host)])];
    for (const h of hosts) {
      try {
        const [hostOnly, port] = h.split(':');
        this.groups = await topology(hostOnly, { port: port ? +port : 1400 });
        this.players.clear();
        for (const g of this.groups) for (const m of g.members) {
          const p = new Player(m); p.model = m.model; this.players.set(m.uuid, p); this.known.set(m.uuid, m.name);
        }
        this.updated = new Date().toISOString();
        return this.snapshot();
      } catch (e) { this.log(`topology from ${h}: ${e.message}`); }
    }
    throw new Error('No Sonos player answered on the network.');
  }
  snapshot() {
    return { updated: this.updated, groups: this.groups.map(g => ({ id: g.id, coordinator: g.coordinator,
      name: g.members.map(m => m.name).join(' + '), rooms: g.members.map(m => ({ uuid: m.uuid, name: m.name, host: m.host, model: m.model })) })) };
  }
  room(nameOrUuid) {
    const k = String(nameOrUuid).toLowerCase();
    return [...this.players.values()].find(p => p.uuid === nameOrUuid || p.name.toLowerCase() === k) || null;
  }
  groupOf(player) { return this.groups.find(g => g.members.some(m => m.uuid === player.uuid)); }
  coordinatorOf(player) { const g = this.groupOf(player); return g ? this.players.get(g.coordinator) || player : player; }
}
