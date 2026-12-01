#!/usr/bin/env bash
# EPIC HOME Server installer for Ubuntu / EpicOS (Intel NUC or any small Linux box). Run with sudo from the server folder.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo"; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  apt-get update && apt-get install -y nodejs npm
fi
id epichome >/dev/null 2>&1 || useradd --system --home /var/lib/epic-home --shell /usr/sbin/nologin epichome

mkdir -p /opt/epic-home-server /etc/epic-home /var/lib/epic-home /srv/music
cp -r "$SRC/src" "$SRC/public" "$SRC/package.json" "$SRC/config.example.json" /opt/epic-home-server/
# the EPIC HOME panel itself (served live at /panel/)
mkdir -p /opt/epic-home-server/panel
for f in index.html demo.html theme.css theme.js logo.svg manifest.json sw.js icon-192.png icon-512.png icon-maskable-512.png apple-touch-icon.png; do
  [ -f "$SRC/../$f" ] && cp "$SRC/../$f" /opt/epic-home-server/panel/
done
# the Möbius Bar Mini Player (served live at /mini/, with PLAY ON)
command -v git >/dev/null || apt-get install -y git
if [ -d /opt/epic-home-server/mini/.git ]; then git -C /opt/epic-home-server/mini pull -q || true
else git clone -q --depth 1 https://github.com/ovidemetrian/PLAY-IT-COOL.git /opt/epic-home-server/mini || echo "Mini Player not downloaded (no internet?). Run the installer again later."; fi
# songs sent from phones land here
mkdir -p "/srv/music/From phones" && chown epichome: "/srv/music/From phones"
[ -f "$SRC/package-lock.json" ] && cp "$SRC/package-lock.json" /opt/epic-home-server/
(cd /opt/epic-home-server && npm install --omit=dev --silent)
[ -f /etc/epic-home/config.json ] || cp /opt/epic-home-server/config.example.json /etc/epic-home/config.json
chown -R epichome: /var/lib/epic-home /etc/epic-home

cp "$SRC/install/epic-home-server.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now epic-home-server
sleep 2
IP=$(hostname -I | awk '{print $1}')
echo
echo "EPIC HOME Server is running: http://$IP:8080"
echo "Config: /etc/epic-home/config.json   Logs: journalctl -u epic-home-server -f"
