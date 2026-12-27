#!/usr/bin/env bash
# doctor.sh: every check of this server that the server can make itself. "sudo tabs-server doctor" runs it.
# One line each: ok, FAIL with what to do, or ? for something it cannot tell. Ends with 1 when anything failed.
set -uo pipefail

ETC=/etc/tabs
LIB=/usr/local/lib/tabs
# The copy of the running release: the folder that was copied here first gets older with every update.
AGAIN='run again: sudo /opt/tabs/current/hosted/setup.sh'
FAILED=0 UNKNOWN=0

ok() { printf 'ok    %s\n' "$1"; }
bad() { FAILED=$((FAILED + 1)); printf 'FAIL  %s\n        %s\n' "$1" "$2"; }
unknown() { UNKNOWN=$((UNKNOWN + 1)); printf '?     %s\n' "$1"; }
part() { printf '\n%s\n' "$1"; }
# test_it <what should be true> <what to do if not> <command...>
test_it() { local what=$1 fix=$2; shift 2; if "$@" >/dev/null 2>&1; then ok "$what"; else bad "$what" "$fix"; fi; }
not() { ! "$@"; }
as() { tabs-server as "$@"; } # only what root owns
ts() { tailscale "$@"; }
# connects <account> <host> <port>
connects() { as "$1" python3 -I -c 'import socket, sys; socket.create_connection((sys.argv[1], int(sys.argv[2])), 4).close()' "$2" "$3"; }
refused_so_far() { nft list counter inet tabs_accounts closed 2>/dev/null | sed -n 's/.*packets \([0-9]*\).*/\1/p'; }
# blocked <account> <host> <port>: it does not connect, and our rule is the reason.
blocked() { local before; before=$(refused_so_far); not connects "$@" && [ "$(refused_so_far)" -gt "${before:-0}" ]; }

part 'This computer'
clock=$(timedatectl show -p NTP -p NTPSynchronized)
if grep -qx NTPSynchronized=yes <<<"$clock"; then ok 'its clock is set from the network'
elif grep -qx NTP=yes <<<"$clock" && [ "$(cut -d. -f1 /proc/uptime)" -lt 600 ]; then unknown 'its clock is not set from the network yet; it has just started. Ask again in 10 minutes'
else bad 'its clock is set from the network' 'timedatectl set-ntp true; then: timedatectl timesync-status'; fi
used=$(df --output=pcent /var/lib/tabs | tail -n 1 | tr -dc 0-9)
if [ "$used" -lt 80 ]; then ok "the disk is $used% full"; else bad "the disk is $used% full" 'free some space, or resize the server'; fi
test_it 'root owns the release, the settings and the services, and only the server can open the data' 'sudo tabs-server precheck says what is wrong' tabs-server precheck
for a in tabs tabs-work; do
  test_it "$a cannot sign in and is in no other group" "check: getent passwd $a; id $a" grep -qx "/usr/sbin/nologin $a" <(printf '%s %s\n' "$(getent passwd "$a" | cut -d: -f7)" "$(id -nG "$a")")
done
test_it 'neither account may use cron or at' "$AGAIN" not grep -qE '^tabs(-work)?$' /etc/cron.allow /etc/at.allow
as tabs-work loginctl enable-linger >/dev/null 2>&1
if [ -e /var/lib/systemd/linger/tabs-work ]; then loginctl disable-linger tabs-work; bad 'the coding account cannot start a session of its own' "$AGAIN (polkit rule)"; else ok 'the coding account cannot start a session of its own'; fi
for p in /var/lib/tabs /home/tabs /var/lib/tabs-incoming "$ETC/firewall"; do test_it "the coding account cannot open $p" "ls -ld $p" not as tabs-work ls "$p"; done
for image in tabs-work tabs-handoff; do
  if [ "$image" = tabs-work ]; then at=/home/tabs-work; else at=/var/lib/$image; fi
  test_it "$at is a disk of its own" "mount $at; journalctl -b | grep $at" mountpoint -q "$at"
  read -r blocks size <<<"$(stat -c '%b %s' "/var/lib/$image.img")"
  test_it 'its space is set aside in full' "sudo fallocate -l $size /var/lib/$image.img" [ $((${blocks:-0} * 512)) -ge "${size:-1}" ]
done
test_it 'a sandbox starts inside the server service' 'sudo apparmor_parser -r /etc/apparmor.d/tabs-bwrap' tabs-server check-sandbox

part 'Network'
test_it 'only your devices can open a connection' "$AGAIN" grep -q 'policy drop' <(nft list chain inet tabs_guard input)
test_it '... also after a restart' 'sudo systemctl enable tabs-firewall@guard' systemctl is-enabled --quiet tabs-firewall@guard.service
test_it 'the rules for the two accounts are loaded, also after a restart' 'sudo systemctl enable --now tabs-firewall@accounts' systemctl is-enabled --quiet tabs-firewall@accounts.service
own=$(ts ip -4 2>/dev/null | head -n 1)
for a in tabs tabs-work; do
  test_it "$a reaches the internet" 'check the name lookup: resolvectl query pkgs.tailscale.com' connects "$a" pkgs.tailscale.com 443
  test_it "$a does not reach the cloud's own address (169.254.169.254)" 'sudo systemctl reload tabs-firewall@accounts' blocked "$a" 169.254.169.254 80
  test_it "$a does not reach private addresses" 'sudo systemctl reload tabs-firewall@accounts' blocked "$a" 10.0.0.1 80
  test_it "$a does not reach the tailnet" 'sudo systemctl reload tabs-firewall@accounts' blocked "$a" "${own:-100.100.100.100}" 4000
  test_it "$a does not reach SSH on this computer" 'sudo systemctl reload tabs-firewall@accounts' blocked "$a" 127.0.0.1 22
done
mkdir -p /run/sshd
ssh=$(sshd -T -C user=root,host=x,addr=203.0.113.1 2>/dev/null)
for line in 'passwordauthentication no' 'kbdinteractiveauthentication no' 'permitrootlogin no' 'allowusers tabs-admin'; do
  test_it "SSH: $line" "$AGAIN" grep -qx "$line" <<<"$ssh"
done
expiry=$(ts status --json 2>/dev/null | python3 -I -c '
import datetime, json, sys
s = json.load(sys.stdin)["Self"]
if not s.get("Online"): print("off")
elif not s.get("KeyExpiry"): print("never")
else: print((datetime.datetime.fromisoformat(s["KeyExpiry"].replace("Z", "+00:00")) - datetime.datetime.now(datetime.timezone.utc)).days)' 2>/dev/null)
case $expiry in
  '' | off) bad 'Tailscale is connected' 'tailscale status; to sign in again use the web console: sudo tailscale up --force-reauth' ;;
  never) ok "Tailscale is connected and this server's key does not expire" ;;
  *) if [ "$expiry" -gt 21 ]; then ok "Tailscale is connected; its key expires in $expiry days"; else bad "Tailscale's key expires in $expiry days" 'tag this server tag:tabs on the Machines page, or turn off its key expiry there'; fi ;;
esac
test_it 'Tailscale SSH is off' 'sudo tailscale set --ssh=false' grep -q '"RunSSH": *false' <(ts debug prefs 2>/dev/null)

part 'Updates'
origins=$(apt-config dump Unattended-Upgrade::Origins-Pattern 2>/dev/null)
for o in 'Google LLC' Tailscale; do test_it "$o updates install by themselves" "$AGAIN" grep -q "origin=$o" <<<"$origins"; done
test_it 'every package source answered in the last 3 days' 'sudo apt-get update shows which one does not' test -n "$(find /var/lib/apt/periodic/update-success-stamp -mmin -4320 2>/dev/null)"
test_it 'security updates install by themselves' 'sudo systemctl enable --now apt-daily-upgrade.timer' systemctl is-enabled --quiet apt-daily-upgrade.timer

part 'Tabs'
# The three that must be here, and every other timer that starts by itself, such as one of a later release.
timers=$(cd /etc/systemd/system && grep -l '^\[Install\]' tabs-*.timer 2>/dev/null)
for u in $(printf '%s\n' tabs-server.service tabs-health.timer tabs-nightly.timer "$timers" | awk '!seen[$0]++'); do
  test_it "$u runs" "sudo systemctl enable --now $u; then: journalctl -u $u" systemctl is-active --quiet "$u"
done
line=$(as tabs "$LIB/health.sh" --show)
case $line in ok*) ok "the server answers and is itself: ${line#ok }" ;; *) bad "the server is not well: ${line#* }" 'sudo tabs-server logs' ;; esac
test_it 'an empty data folder stops the server instead of starting over' "$AGAIN" grep -qx BOATHOUSE_REQUIRE_DATA=1 "$ETC/server.env"
test_it 'someone is told when this server goes quiet' "$AGAIN, and give it a ping address" grep -q '^HEALTH_PING_URL=https' "$ETC/host.env"
# What only the app knows, such as phone alerts and off-site backups: the hosted plugin puts { ok, text } lines in /health.
app=$(curl -fsS -m 8 http://127.0.0.1:4000/health 2>/dev/null | python3 -I -c '
import json, sys
for c in json.load(sys.stdin)["plugins"]["hosted"]["checks"]:
    print("ok" if c.get("ok") is True else "bad", " ".join(str(c.get("text", "")).split())[:200])' 2>/dev/null)
if [ -n "$app" ]; then
  while read -r how text; do if [ "$how" = ok ]; then ok "$text"; else bad "$text" 'see Settings > Hosted server in the app'; fi; done <<<"$app"
else
  unknown 'phone alerts, backups and the bucket rules: this release does not report them here. Check them in the app'
fi

part 'Coding'
test_it 'coding sessions can run (tabs-worker.service)' "journalctl -u tabs-worker; it stays off until it is paired. To pair it, $AGAIN" systemctl is-active --quiet tabs-worker.service
# The account can replace these programs, so they run inside its limits.
for t in node pnpm claude codex; do test_it "$t is installed" "$AGAIN" tabs-server check-work "$t" --version; done
test_it 'Claude Code is signed in' 'sudo tabs-server work claude auth login' tabs-server check-work claude auth status
test_it 'Codex is signed in' 'sudo tabs-server work codex login --device-auth' tabs-server check-work codex login status

printf '\n%s\n' "$FAILED failed, $UNKNOWN could not be checked."
[ "$FAILED" = 0 ]
