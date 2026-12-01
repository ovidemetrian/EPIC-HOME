// A pretend Home Assistant for testing without a house: lights in areas, two locks (one jams), a thermostat,
// one light that is offline. Answers the REST API the way Home Assistant does, token included.
import http from 'node:http';

export const TOKEN = 'test-token';
const ent = (entity_id, state, area, attributes = {}) => ({ entity_id, state, area, attributes: { friendly_name: attributes.friendly_name || entity_id.split('.')[1].replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()), ...attributes } });
export const S = [
  ent('light.living_room_cans', 'off', 'Living Room', { brightness: 0 }),
  ent('light.living_room_lamp', 'on', 'Living Room', { brightness: 255 }),
  ent('light.bedroom_ceiling', 'on', 'Main Bedroom', { brightness: 200 }),
  ent('light.dining_pendant', 'off', 'Dining Room', { brightness: 0 }),
  ent('light.patio_string', 'unavailable', 'Backyard', { friendly_name: 'Patio string lights' }),
  ent('lock.front_door', 'unlocked', null, { friendly_name: 'Front door' }),
  ent('lock.garage_door', 'unlocked', null, { friendly_name: 'Garage door', jams: true }),
  ent('climate.house', 'cool', null, { friendly_name: 'House thermostat', temperature: 74 }),
  ent('media_player.living_room', 'playing', 'Living Room'),
];
export const calls = [];

export function start(port = 8123) {
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', c => body += c); req.on('end', () => {
      const send = (code, obj) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(obj));
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return res.writeHead(401).end('401: Unauthorized');
      const url = new URL(req.url, 'http://x'); let m;
      const pub = s => ({ entity_id: s.entity_id, state: s.state, attributes: Object.fromEntries(Object.entries(s.attributes).filter(([k]) => k !== 'jams')) });
      if (url.pathname === '/api/') return send(200, { message: 'API running.' });
      if (url.pathname === '/api/states') return send(200, S.map(pub));
      if ((m = /^\/api\/states\/(.+)$/.exec(url.pathname))) { const s = S.find(x => x.entity_id === decodeURIComponent(m[1])); return s ? send(200, pub(s)) : send(404, { message: 'Entity not found.' }); }
      if (url.pathname === '/api/template' && req.method === 'POST') {
        const t = JSON.parse(body || '{}').template || ''; const a = /area_entities\("([^"]*)"\)/.exec(t);
        return res.writeHead(200, { 'Content-Type': 'text/plain' }).end(JSON.stringify(a ? S.filter(s => s.area === a[1]).map(s => s.entity_id) : []));
      }
      if ((m = /^\/api\/services\/(\w+)\/(\w+)$/.exec(url.pathname)) && req.method === 'POST') {
        const data = JSON.parse(body || '{}'); const ids = [].concat(data.entity_id || []);
        calls.push({ service: `${m[1]}.${m[2]}`, ids, data });
        for (const id of ids) {
          const s = S.find(x => x.entity_id === id); if (!s || s.state === 'unavailable') continue;
          if (m[2] === 'turn_off') { s.state = 'off'; s.attributes.brightness = 0; }
          if (m[2] === 'turn_on') { s.state = 'on'; s.attributes.brightness = Math.round((data.brightness_pct ?? 100) * 2.55); }
          if (m[2] === 'lock') s.state = s.attributes.jams ? 'jammed' : 'locked';
          if (m[2] === 'set_temperature') s.attributes.temperature = data.temperature;
        }
        return send(200, []);
      }
      send(404, { message: 'Not found' });
    });
  }).listen(port, '127.0.0.1');
  return () => srv.close();
}

if (import.meta.url === `file://${process.argv[1]}`) { start(); console.log('mock Home Assistant on 127.0.0.1:8123, token "test-token"'); }
