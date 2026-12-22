#!/bin/bash
# Run from a trusted copy of relay/ on the cloud host. First deployment only.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
unit=pocket-relay-v2
dest=/opt/$unit
service=/etc/systemd/system/$unit.service
main=${POCKET_NGINX_MAIN:?Set POCKET_NGINX_MAIN to the absolute path of the nginx configuration}
site=${POCKET_NGINX_SITE:?Set POCKET_NGINX_SITE to the existing site configuration}
web=${POCKET_NGINX_SERVICE:?Set POCKET_NGINX_SERVICE to the systemd unit to reload}
[[ "$main" = /* && "$site" = /* && "$web" =~ ^[a-zA-Z0-9_.@-]+\.service$ ]]
test "$(id -u)" = 0
test ! -e "$dest" && test ! -e "$service" || { echo 'Existing installation. No changes.'; exit 1; }
test ! -e /var/lib/pocket-relay-v2 || { echo 'Existing registry'; exit 1; }
test "$(grep -Fc 'include /opt/codex-pocket/link.conf;' "$site")" = 1
if grep -q 'pocket2_\|/opt/pocket-relay-v2/' "$site"; then exit 1; fi
if ss -H -ltn 'sport = :18761' | grep -q .; then echo 'Port already in use'; exit 1; fi
nginx -t -c "$main"
systemctl is-active -q "$web"
backup=$(mktemp -d /root/pocket-1.0-rollback-XXXXXXXX)
cp -a "$site" "$main" /opt/codex-pocket/link.conf "$backup/"
echo "Rollback directory $backup"
sha256sum "$site" > "$backup/pre.sha256"
{
  cat zones.conf
  echo
  awk '{print} /include \/opt\/codex-pocket\/link.conf;/{print "    include /opt/pocket-relay-v2/nginx.conf;"}' "$site"
} > "$backup/site.new"
restore(){
    set +e
    if cmp -s "$site" "$backup/site.new"; then
        cp -a "$backup/tls.conf" "$site"
        nginx -t -c "$main" && systemctl reload "$web"
    fi
    systemctl disable --now "$unit" >/dev/null 2>&1
    echo "Activation failed, inspect $backup" >&2
}
trap restore ERR
install -d -m 755 "$dest"
install -m 644 pocket.py nginx.conf "$dest/"
install -m 700 admin "$dest/"
install -m 644 "$unit.service" "$service"
systemctl daemon-reload
systemctl enable --now "$unit"
for i in {1..20}; do
    if test "$(curl --noproxy '*' -s -m 2 -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:18761/pocket/v2/enroll || :)" = 403; then break; fi
    sleep .4
done
systemctl is-active -q "$unit"
test "$(curl --noproxy '*' -s -m 2 -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:18761/pocket/v2/enroll)" = 403
sha256sum -c "$backup/pre.sha256"
cp -a "$site" "$site.pocket-next"
cat "$backup/site.new" > "$site.pocket-next"
mv -f "$site.pocket-next" "$site"
nginx -t -c "$main"
systemctl reload "$web"
sleep 1
test "$(curl --noproxy '*' -s -m 6 --resolve monitor.wquan0717.top:443:127.0.0.1 -o /dev/null -w '%{http_code}' -X POST https://monitor.wquan0717.top/pocket/v2/enroll)" = 403
cmp -s /opt/codex-pocket/link.conf "$backup/link.conf"
sha256sum "$site" > "$backup/post.sha256"
trap - ERR
echo 'PASS new path rejects unknown invitation, original Pocket configuration unchanged'
