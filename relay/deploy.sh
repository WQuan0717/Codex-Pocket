#!/bin/bash
# Fresh deployment only. HTTPS site and its Nginx includes are configured manually.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
unit=pocket-relay-v2
dest=/opt/$unit
service=/etc/systemd/system/$unit.service
test "$(id -u)" = 0 || { echo 'Run as root on the relay host.' >&2; exit 1; }
for cmd in systemctl ss install; do command -v "$cmd" >/dev/null; done
/usr/bin/python3 -I -B -c 'import sys,sqlite3,asyncio; assert sys.version_info >= (3,11) and sqlite3.sqlite_version_info >= (3,38)'
for path in "$dest" "$service" "/var/lib/$unit" "/var/lib/private/$unit"; do
  if [[ -e "$path" || -L "$path" ]]; then echo "Existing installation at $path. No changes." >&2; exit 1; fi
done
for file in pocket.py admin nginx.conf zones.conf "$unit.service" LICENSE; do test -s "$file"; done
listeners=$(ss -H -ltn 'sport = :18761')
test -z "$listeners" || { echo 'Port 18761 already in use.' >&2; exit 1; }
install -d -m 0755 "$dest"
install -m 0644 pocket.py nginx.conf zones.conf LICENSE "$dest/"
install -m 0700 admin "$dest/"
install -m 0644 "$unit.service" "$service"
systemctl daemon-reload
systemctl enable --now "$unit.service"
for i in {1..20}; do
  if systemctl is-active --quiet "$unit.service" && [[ -f /var/lib/$unit/registry.db ]] && "$dest/admin" status >/dev/null; then
    echo 'Local relay ready. Configure the two Nginx includes as documented.'
    exit 0
  fi
  sleep 0.5
done
echo "Startup failed. Check journalctl -u $unit. No Nginx files were changed." >&2
exit 1
