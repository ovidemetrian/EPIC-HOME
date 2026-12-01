// A pretend Sonos household for testing without speakers: four rooms, each its own port on 127.0.0.1.
// It answers the same SOAP calls real players do, keeps state, and fetches queued music like a speaker would.
import http from 'node:http';

const ROOMS = [
  { name: 'Living Room', uuid: 'RINCON_LIVING01400', port: 1401, model: 'Arc Ultra' },
  { name: 'Main Bedroom', uuid: 'RINCON_BEDROOM01400', port: 1402, model: 'Beam' },
  { name: 'Dining Room', uuid: 'RINCON_DINING01400', port: 1403, model: 'Five' },
  { name: 'Backyard', uuid: 'RINCON_BACKYARD01400', port: 1404, model: 'Era 100' },
];
const S = Object.fromEntries(ROOMS.map(r => [r.uuid, { ...r, coord: r.uuid, state: 'STOPPED', vol: 20, mute: false, queue: [], uri: '', night: 0, speech: 0, sleep: '', fetched: [] }]));
S.RINCON_BACKYARD01400.coord = 'RINCON_DINING01400'; // start with Dining + Backyard grouped
export const state = S;

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const val = (x, n) => { const m = new RegExp(`<${n}>([\\s\\S]*?)</${n}>`).exec(x); return m ? m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&') : ''; };
const reply = (action, urn, inner = '') => `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${action}Response xmlns:u="${urn}">${inner}</u:${action}Response></s:Body></s:Envelope>`;

function zgs() {
  const coords = [...new Set(Object.values(S).map(p => p.coord))];
  const groups = coords.map(c => `<ZoneGroup Coordinator="${c}" ID="${c}:1">` + Object.values(S).filter(p => p.coord === c)
    .map(p => `<ZoneGroupMember UUID="${p.uuid}" Location="http://127.0.0.1:${p.port}/xml/device_description.xml" ZoneName="${p.name}" ModelName="${p.model}"/>`).join('')
    + (c === 'RINCON_LIVING01400' ? `<ZoneGroupMember UUID="RINCON_SUB01400" Location="http://127.0.0.1:1499/x" ZoneName="Living Room" Invisible="1"/>` : '') + '</ZoneGroup>');
  return `<ZoneGroupState><ZoneGroups>${groups.join('')}</ZoneGroups></ZoneGroupState>`;
}

export function start() {
  const servers = ROOMS.map(r => http.createServer((req, res) => {
    let body = ''; req.on('data', c => body += c); req.on('end', async () => {
      const [urn, action] = (req.headers.soapaction || '').replace(/"/g, '').split('#');
      const me = S[r.uuid]; let inner = '';
      const off = () => { res.writeHead(500).end('<errorCode>701</errorCode>'); };
      switch (action) {
        case 'GetZoneGroupState': inner = `<ZoneGroupState>${esc(zgs())}</ZoneGroupState>`; break;
        case 'Play': if (me.coord !== me.uuid) return off(); me.state = 'PLAYING';
          // like a speaker: pull the first queued file (range request) to prove the URL works
          if (me.uri.startsWith('x-rincon-queue') && me.queue[0]) { try { const f = await fetch(me.queue[0].uri, { headers: { Range: 'bytes=0-1023' } }); me.fetched.push(f.status); } catch { me.fetched.push('fail'); } }
          break;
        case 'Pause': case 'Stop': me.state = 'PAUSED_PLAYBACK'; break;
        case 'Next': case 'Previous': break;
        case 'Seek': me.lastSeek = val(body, 'Target'); break;
        case 'GetTransportInfo': inner = `<CurrentTransportState>${S[me.coord].state}</CurrentTransportState>`; break;
        case 'GetVolume': inner = `<CurrentVolume>${me.vol}</CurrentVolume>`; break;
        case 'SetVolume': me.vol = +val(body, 'DesiredVolume'); break;
        case 'SetGroupVolume': Object.values(S).filter(p => p.coord === me.uuid).forEach(p => p.vol = +val(body, 'DesiredVolume')); break;
        case 'SetMute': me.mute = val(body, 'DesiredMute') === '1'; break;
        case 'SetEQ': if (val(body, 'EQType') === 'NightMode') me.night = +val(body, 'DesiredValue'); else me.speech = +val(body, 'DesiredValue'); break;
        case 'ConfigureSleepTimer': me.sleep = val(body, 'NewSleepTimerDuration'); break;
        case 'BecomeCoordinatorOfStandaloneGroup': Object.values(S).filter(p => p.coord === me.uuid && p !== me).forEach(p => p.coord = p.uuid); me.coord = me.uuid; break;
        case 'SetAVTransportURI': { const u = val(body, 'CurrentURI');
          if (u.startsWith('x-rincon:')) { Object.values(S).filter(p => p.coord === me.uuid && p !== me).forEach(p => p.coord = p.uuid); me.coord = u.slice(9); }
          else me.uri = u; break; }
        case 'RemoveAllTracksFromQueue': me.queue = []; break;
        case 'AddURIToQueue': me.queue.push({ uri: val(body, 'EnqueuedURI'), meta: val(body, 'EnqueuedURIMetaData') }); break;
        case 'GetPositionInfo': { const t = me.uri.startsWith('x-sonos-htastream') ? { uri: me.uri, meta: '' } : me.queue[0]; inner = `<TrackURI>${esc(t?.uri || '')}</TrackURI><TrackMetaData>${esc(t?.meta || '')}</TrackMetaData><RelTime>0:00:05</RelTime><TrackDuration>0:00:03</TrackDuration>`; break; }
        default: return res.writeHead(500).end(`<errorCode>401</errorCode><!-- ${action} -->`);
      }
      res.writeHead(200, { 'Content-Type': 'text/xml' }).end(reply(action, urn, inner));
    });
  }).listen(r.port, '127.0.0.1'));
  return () => servers.forEach(s => s.close());
}

if (import.meta.url === `file://${process.argv[1]}`) { start(); console.log('mock Sonos on 127.0.0.1:1401-1404'); }
