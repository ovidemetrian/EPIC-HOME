// EPIC HOME Server: Home Assistant, the local engine for lights, locks and climate.
// Talks to Home Assistant's REST API inside the house with a long-lived access token. No cloud.

export class HomeAssistant {
  constructor({ url, token, log = () => {} } = {}) {
    this.url = (url || '').replace(/\/+$/, ''); this.token = token || ''; this.log = log;
  }
  get configured() { return !!(this.url && this.token); }

  async call(method, path, body, timeout = 6000) {
    if (!this.configured) throw new Error('Home Assistant is not set up on this box yet.');
    const res = await fetch(this.url + path, {
      method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout),
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
    });
    if (res.status === 401) throw new Error('Home Assistant refused the token. Make a new long-lived token in Home Assistant and paste it in the box.');
    const text = await res.text();
    if (!res.ok) throw new Error(`Home Assistant said ${res.status}${text ? `: ${text.slice(0, 120)}` : ''}`);
    try { return JSON.parse(text); } catch { return text; }
  }

  ping() { return this.call('GET', '/api/'); }
  states() { return this.call('GET', '/api/states'); }
  state(id) { return this.call('GET', `/api/states/${encodeURIComponent(id)}`); }
  service(domain, service, data = {}) { return this.call('POST', `/api/services/${domain}/${service}`, data, 15000); }

  // Which entities live in a room. Home Assistant areas carry the room names, the same ones as the speakers.
  async areaEntities(area) {
    const out = await this.call('POST', '/api/template', { template: `{{ area_entities(${JSON.stringify(area)}) | tojson }}` });
    try { return Array.isArray(out) ? out : JSON.parse(out); } catch { return []; }
  }

  async summary() {
    const all = await this.states();
    const by = d => all.filter(s => s.entity_id.startsWith(d + '.'));
    const name = s => s.attributes?.friendly_name || s.entity_id;
    const unavailable = all.filter(s => /^(light|lock|climate|switch|cover|media_player)\./.test(s.entity_id) && (s.state === 'unavailable' || s.state === 'unknown')).map(name);
    return { lights: by('light').length, locks: by('lock').length, climate: by('climate').length,
      lightsOn: by('light').filter(s => s.state === 'on').length,
      unlocked: by('lock').filter(s => s.state === 'unlocked').map(name), unavailable };
  }
}

// ---- What each scene does with lights, locks and climate ----
// target: "room" = the Home Assistant area with the scene's room name, "all" = the whole house.
export const DEFAULT_HA_SCENES = {
  morning:   [{ service: 'light.turn_on', target: 'room', data: { brightness_pct: 70, transition: 20 } }],
  dinner:    [{ service: 'light.turn_on', target: 'room', data: { brightness_pct: 40, transition: 5 } }],
  cinema:    [{ service: 'light.turn_on', target: 'room', data: { brightness_pct: 8, transition: 6 } }],
  party:     [{ service: 'light.turn_on', target: 'all', data: { brightness_pct: 80, transition: 3 } }],
  relax:     [{ service: 'light.turn_on', target: 'room', data: { brightness_pct: 30, transition: 8 } }],
  goodnight: [
    { service: 'light.turn_off', target: 'all', data: { transition: 10 } },
    { service: 'lock.lock', target: 'all', verify: 'locked' },
    { service: 'climate.set_temperature', target: 'all', data: { temperature: 68 } },
  ],
};

const PLAIN = { 'light.turn_on': 'lights set', 'light.turn_off': 'lights off', 'lock.lock': 'locked', 'climate.set_temperature': 'temperature set' };

// Run a scene's Home Assistant part. Every result is checked where it can be; nothing is claimed that wasn't confirmed.
export async function runHaScene({ ha, actions, room, log }) {
  const done = [], warnings = [];
  if (!ha?.configured || !actions?.length) return { done, warnings };
  let states;
  try { states = await ha.states(); } catch (e) { warnings.push(`Home Assistant not reachable: ${e.message}`); return { done, warnings }; }
  const name = id => states.find(s => s.entity_id === id)?.attributes?.friendly_name || id;
  const roomIds = room ? await ha.areaEntities(room).catch(() => []) : [];

  for (const a of actions) {
    const [domain, service] = a.service.split('.');
    let ids = (a.target === 'room' ? roomIds : states.map(s => s.entity_id)).filter(id => id.startsWith(domain + '.'));
    if (a.entities) ids = a.entities;
    ids = ids.filter(id => (states.find(s => s.entity_id === id)?.state ?? 'x') !== 'unavailable');
    if (!ids.length) continue;   // no lights in that room, no locks in the house: nothing to do, nothing to report
    try {
      await ha.service(domain, service, { entity_id: ids, ...(a.data || {}) });
      let label = PLAIN[a.service] || a.service;
      if (a.service === 'climate.set_temperature' && a.data?.temperature) label = `${a.data.temperature}° set`;
      if (a.verify) {
        await new Promise(r => setTimeout(r, a.verifyAfterMs ?? 2500));   // locks take a moment to throw the bolt
        const after = await Promise.all(ids.map(id => ha.state(id).catch(() => ({ entity_id: id, state: 'unknown' }))));
        const bad = after.filter(s => s.state !== a.verify);
        bad.forEach(s => warnings.push(`${name(s.entity_id)} did not ${a.verify === 'locked' ? 'lock' : `reach ${a.verify}`}. Check it.`));
        if (bad.length < ids.length) done.push(`${ids.length - bad.length} ${a.verify}`);
      } else done.push(`${label}${a.target === 'room' && room ? ` in ${room}` : ''}`);
    } catch (e) { warnings.push(`${a.service} failed: ${e.message}`); }
  }
  log?.(`Home Assistant: ${[...done, ...warnings].join('; ') || 'nothing to do'}`);
  return { done, warnings };
}
