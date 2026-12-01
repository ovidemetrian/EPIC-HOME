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
| **Panels** | The live EPIC HOME panel at `/panel/`, and the technician's page at `/`. Both install on the home screen as apps. |

## The live panel

Open `http://<box>:8080/panel/` on any phone or tablet in the house. It's the same EPIC HOME panel as the [GitHub demo](https://ovidemetrian.github.io/EPIC-HOME/), with three differences:

- **The rooms are the real rooms.** The panel reads them from the speakers, with their real names.
- **Every press reaches the speakers:** play, pause, skip, volume, mute, grouping, TV sound, HUSH and RESUME, and scenes. Scenes run on the box, with real music from the drive and NAS.
- **What a person says, happens.** Voice commands change the panel, and the panel's change goes to the speakers.

It also listens the other way. Changes made in the Sonos app, by Claude or from a keypad show up on the panel within a few seconds. A green **LIVE** chip at the top says it's connected to the box.

The box's own page (`http://<box>:8080/`) is the technician's view: rooms, the music library, scenes, FIX-IT and Installer mode.

## Install on the box (Ubuntu / EpicOS)

```bash
git clone https://github.com/ovidemetrian/EPIC-HOME.git
cd EPIC-HOME/server
sudo bash install/install.sh
```

- Config: `/etc/epic-home/config.json`
- Logs: `journalctl -u epic-home-server -f`
- Music on the box's own drive: `/srv/music`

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
POST /api/rooms/:room/volume          {"volume": 30}
POST /api/rooms/:room/group-volume    {"volume": 30}
POST /api/rooms/:room/tv | night | speech | sleep {"minutes": 30}
POST /api/rooms/:room/join            {"to": "Living Room"}
POST /api/rooms/:room/leave
POST /api/rooms/:room/library         {"album": id} | {"tracks": [ids]} | {"search": "..."} | {"shuffle": true, "genre": "jazz"}
GET  /api/library/albums | /artists | /album/:id | /search?q=
POST /api/library/scan
POST /api/scene/:id                   {"room": "Living Room"}
GET  /api/doctor        POST /api/doctor/repair
POST /api/setup/learn
```

## Try it without speakers

`test/mock-sonos.js` is a pretend four-room Sonos house that answers like real players do, down to fetching the queued music from the box.

```bash
npm install
npm run mock          # pretend speakers on 127.0.0.1:1401-1404
# in a second terminal, with "sonosHosts": ["127.0.0.1:1401"] and "publicHost": "127.0.0.1" in config.json:
npm start
```

## Honest limits

- It uses Sonos's local network control, the same control used by Home Assistant and most pro control systems. Sonos doesn't officially document it, and a future firmware update could change it.
- The box and the speakers must be on the same network or VLAN, or have SSDP and port 1400 bridged between them.
- Apple Music, Spotify and other streaming services still go through the Sonos app or Claude's Sonos connector. This box handles your own music.
- Lights come next.

---

Design by Ovi Demetrian · Smart Homes by Ovi / Media Content Delivery, LLC
Built with Claude · Not affiliated with Sonos, Inc.
