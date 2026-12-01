# EPIC HOME Server

The box behind the EPIC HOME panel. It's a small local server for an Intel NUC, or any little Linux computer in the house. It runs the Sonos speakers directly over the home network and streams music from the local hard drive and the NAS to any room.

**No cloud. No Sonos developer keys. It keeps working with the internet down.**

## What it does

| | |
|---|---|
| **Rooms** | Play, pause, skip, room and group volume, mute, grouping, TV sound, night sound, speech enhancement, sleep timer |
| **Music** | Indexes the local drive and the NAS (MP3, FLAC, M4A/AAC, WAV, AIFF, OGG). Reads the tags, falls back to Artist/Album folder names and finds covers. Streams to Sonos with seeking. New music on the NAS shows up on the next rescan. |
| **Scenes** | Morning, Dinner, Cinema, Party, Relax, Goodnight. These are the same scenes as the EPIC HOME panel, and you can add your own in the config. |
| **Fix-it** | Every 5 minutes it checks the house, and if rooms that belong together have split, it regroups them by itself. It also reports offline speakers and an unmounted NAS in plain words. |
| **Installer mode** | One press learns the house as installed (every room and which rooms play together) and saves that as how it should stay. |
| **Panels** | The live EPIC HOME panel at `/panel/`, the Möbius Bar Mini Player at `/mini/`, and the technician's page at `/`. All three can go on the home screen, but as shortcuts: the box serves plain `http` on the home network, and phones only install full apps from secure `https` pages. |

## The live panel

Open `http://<box>:8080/panel/` on any phone or tablet in the house. It's the same EPIC HOME panel as the [GitHub demo](https://ovidemetrian.github.io/EPIC-HOME/), with three differences:

- **The rooms are the real rooms.** The panel reads them from the speakers, with their real names.
- **Every press reaches the speakers:** play, pause, skip, volume, mute, grouping, TV sound, HUSH and RESUME, and scenes. Scenes run on the box, with real music from the drive and NAS.
- **What a person says, happens.** Voice commands change the panel, and the panel's change goes to the speakers.

It also listens the other way. Changes made in the Sonos app, by Claude or from a keypad show up on the panel within a few seconds. A green **LIVE** chip at the top says it's connected to the box.

The box's own page (`http://<box>:8080/`) is the technician's view: rooms, the music library, scenes, FIX-IT and Installer mode.

## Music from the phone: the Möbius Bar Mini Player

The box also serves the [Möbius Bar Mini Player](https://github.com/ovidemetrian/PLAY-IT-COOL) at `http://<box>:8080/mini/`. Install that copy on the phone at home and it gets a **PLAY ON** chip at the top:

- **THIS PHONE:** works exactly like the Mini Player everywhere else.
- **A room:** the song playing on the phone goes to that room's speakers. The phone goes silent and keeps the waves, the lights and the timeline running in step, so it becomes the remote and the show screen. Play, pause, next, previous and dragging the cover along the timeline all follow to the room.

Each song is copied to the box once, into `From phones` inside the music library, so it's there afterwards for any room or scene. The same song sent again is recognised by its content and isn't copied twice. The Mini Player on GitHub Pages stays as it is: a secure web page can't talk to the box on the home network, so PLAY ON only appears in the box's copy.

**The NAS in the player:** the box's copy also has a **🗄 NAS** key on the Songs page. It lists every album on the NAS and the hard drive, with covers and search. Tap an album or a search result and it loads into the player's own list, with the same timeline, next/previous, cover and waves. On THIS PHONE it streams from the box. In a room, the room plays it straight from the NAS and nothing is copied. The key then reads **📱 PHONE** and goes back to your own songs.

## Lights, locks and climate (Home Assistant)

The box drives the speakers itself. Everything else goes through [Home Assistant](https://www.home-assistant.io/), running locally, either on the same NUC or on its own box (a Home Assistant Green, for example). Home Assistant handles Lutron, Hue, Z-Wave, Zigbee, Thread and Matter, so EPIC HOME works the same whatever brand is in the house.

1. In Home Assistant, give each area the same name as the room's speaker (Living Room, Kitchen…).
2. Make a long-lived access token (your Home Assistant profile → Security).
3. On the box page, go to FIX-IT → Home Assistant, paste the address and the token, and press CONNECT. The box only saves them after Home Assistant answers.

What the scenes do with them:

| Scene | Lights, locks, climate |
|---|---|
| Morning | Room lights to 70%, rising over 20 seconds |
| Dinner | Room lights to 40% |
| Cinema | Room lights to 8% |
| Party | Every light to 80% |
| Relax | Room lights to 30% |
| Goodnight | Every light off, every lock locked and checked, night temperature (68° unless `nightTemperature` says otherwise) |

Every lock is checked after Goodnight. If one doesn't confirm, the panel names it ("Garage door did not lock. Check it.") instead of claiming the house is locked. Devices that are offline are skipped and listed on FIX-IT. Any scene can be changed with `haScenes` in the config, in the same format as the defaults in `src/ha.js`.

## Install on the box (Ubuntu / EpicOS)

```bash
git clone https://github.com/ovidemetrian/EPIC-HOME.git
cd EPIC-HOME/server
sudo bash install/install.sh
```

- Config: `/etc/epic-home/config.json`
- Logs: `journalctl -u epic-home-server -f`
- Music on the box's own drive: `/srv/music` (songs sent from phones go to `/srv/music/From phones`)
- The installer also downloads the Mini Player for `/mini/`

### The NAS

Mount the share on the box and add the path to `musicFolders`. Read-only is enough. For example, in `/etc/fstab`:

```
//192.168.1.20/music  /mnt/nas/music  cifs  ro,guest,uid=epichome,_netdev,x-systemd.automount  0  0
```

The service waits for network mounts. If the NAS is off, its music stays in the index and the problem shows on FIX-IT. Nothing is wiped.

## Config

```json
{
  "port": 8080,
  "musicFolders": ["/srv/music", "/mnt/nas/music"],
  "sonosHosts": [],
  "token": "",
  "autoRepair": true,
  "homeAssistant": { "url": "http://homeassistant.local:8123", "token": "…", "nightTemperature": 68 },
  "house": { "rooms": [], "zones": [] },
  "scenes": {
    "bbq": { "label": "BBQ", "rooms": ["Dining Room", "Backyard"], "group": true,
             "source": { "library": { "shuffle": true, "genre": "blues" } }, "volume": 40 }
  }
}
```

- **sonosHosts:** optional speaker IPs, for networks where discovery is blocked. These fill in by themselves after Installer mode.
- **token:** set one to lock the API. Then open the page once as `http://<box>:8080/?token=...`.
- **Scene fields:** `rooms` (`"all"`, `"current"` or a list of names), `group`, `source` (`"tv"`, `"stop"` or `{ "library": { "shuffle", "genre", "album" } }`), `volume`, `fadeSeconds`, `nightAfter`, `speech`, `muteOthers`, `sleepMinutes`, `confirm`.

## API (for the EPIC HOME panel and for Claude)

```
GET  /api/status                      rooms, library, scenes, recent activity
GET  /api/rooms                       every group: state, now playing, volumes
POST /api/rooms/:room/play|pause|next|prev
POST /api/rooms/:room/seek            {"seconds": 92}
POST /api/rooms/:room/volume          {"volume": 30}
POST /api/rooms/:room/group-volume    {"volume": 30}
POST /api/rooms/:room/tv | night | speech | sleep {"minutes": 30}
POST /api/rooms/:room/join            {"to": "Living Room"}
POST /api/rooms/:room/leave
POST /api/rooms/:room/library         {"album": id} | {"tracks": [ids]} | {"search": "..."} | {"shuffle": true, "genre": "jazz"}
GET  /api/library/albums | /artists | /album/:id | /search?q=
POST /api/upload?name=song.mp3        the song file as the body; saved once in "From phones", returns its track
POST /api/library/scan
POST /api/scene/:id                   {"room": "Living Room"}
GET  /api/doctor        POST /api/doctor/repair
POST /api/setup/learn
GET  /api/ha                          Home Assistant: connected, lights, locks, what is not answering
POST /api/config/ha                   {"url": "...", "token": "..."}  (saved only if Home Assistant answers)
POST /api/ha/service                  {"service": "light.turn_on", "entity_id": "light.kitchen", "data": {"brightness_pct": 50}}
```

## Try it without speakers

`test/mock-sonos.js` is a pretend four-room Sonos house that answers like real players do, down to fetching the queued music from the box. `test/mock-ha.js` is a pretend Home Assistant with lights in rooms, two locks (one jams on purpose), a thermostat and one light that's offline.

```bash
npm install
npm run mock          # pretend speakers on 127.0.0.1:1401-1404
npm run mock-ha       # pretend Home Assistant on 127.0.0.1:8123, token "test-token"
# in a second terminal, with "sonosHosts": ["127.0.0.1:1401"] and "publicHost": "127.0.0.1" in config.json:
npm start
```

## Honest limits

- It uses Sonos's local network control, the same control used by Home Assistant and most pro control systems. Sonos doesn't officially document it, and a future firmware update could change it.
- The box and the speakers must be on the same network or VLAN, or have SSDP and port 1400 bridged between them.
- Apple Music, Spotify and other streaming services still go through the Sonos app or Claude's Sonos connector. This box handles your own music.
- On the live panel, the LIGHTS, SECURITY and CLIMATE pages are still the demo. Today Home Assistant is reached through the scenes. Wiring those pages to Home Assistant is the next step.

---

Design by Ovi Demetrian · Smart Homes by Ovi / Media Content Delivery, LLC
Built with Claude · Not affiliated with Sonos, Inc.
