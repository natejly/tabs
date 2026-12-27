#!/usr/bin/env bash
# health.sh: one check of the Tabs server, under the server's own account. tabs-health.timer runs it every minute.
# Prints one line. Ends with 0 when systemd has nothing to do, also for a fault that a restart cannot fix. After five bad checks in a row
# it ends with 10 (the server does not answer) or 11 (its scheduler stopped), and tabs-restart.service runs `health.sh --restart` as root.
# When the server is well it calls the outside health check, which sends the email if those calls stop or this one reports a failure.
#
# GET /health?proof= tells the server that owns the data folder from anything else on the port. GET /ready answers 200 or 503 with
#   { "state": "starting" | "migrating" | "hold" | "stopping" | "running", "reasons": [ "text" or { "id", "text" } ] }
# and "scheduler" is the one reason a restart fixes. A release without /ready is judged by /health and by free disk space.
set -uo pipefail

RUN=${TABS_RUN:-/run/tabs}
STATE=${RUNTIME_DIRECTORY:-/run/tabs-health}
UNIT=tabs-server.service
BAD_CHECKS=5            # in a row, before a restart
REPORT_AFTER=3          # in a row, before the outside check is told
RESTART_EVERY=1800      # seconds between restarts, at least
MARKER_MAX=900          # a hold or maintenance older than this was forgotten
START_GRACE=600         # migrations run before the server answers

ctl() { "${TABS_SYSTEMCTL:-systemctl}" "$@"; }
age() { echo $(($(date +%s) - $(stat -c %Y "$1" 2>/dev/null || echo 0))); }
count() { cat "$STATE/$1" 2>/dev/null || echo 0; }

# "fresh <name>" or "old <name> <minutes>" for a marker that is there, nothing otherwise.
marker() {
  local f a
  for f in hold maintenance; do
    [ -e "$RUN/$f" ] || continue
    a=$(age "$RUN/$f")
    if [ "$a" -lt "$MARKER_MAX" ]; then echo "fresh $f"; else echo "old $f $((a / 60))"; fi
    return
  done
}

restart() {
  local pid i how=${MONITOR_EXIT_STATUS:-}
  [ "$(id -u)" = 0 ] || { echo 'health.sh --restart is for tabs-restart.service.' >&2; exit 2; }
  case $how in 10 | 11) ;; *) exit 0 ;; esac
  case $(marker) in fresh*) echo 'Not restarting: an update or a hold is under way.'; exit 0 ;; esac
  if [ -e "$RUN/last-restart" ] && [ "$(age "$RUN/last-restart")" -lt "$RESTART_EVERY" ]; then echo 'Not restarting: the last restart was under 30 minutes ago.'; exit 0; fi
  touch "$RUN/last-restart"
  if [ "$how" = 11 ]; then echo 'Restarting: the scheduler stopped.'; ctl restart --no-block "$UNIT"; exit; fi
  # A process that has not answered for five minutes will not end its turns either, so it gets 30 seconds. systemd starts the next one.
  echo 'Restarting: the server does not answer.'
  pid=$(ctl show -p MainPID --value "$UNIT")
  ctl kill --kill-whom=main --signal=TERM "$UNIT"
  for ((i = 0; i < 30; i++)); do
    sleep 1
    [ "$(ctl show -p MainPID --value "$UNIT")" = "$pid" ] || exit 0
  done
  ctl kill --kill-whom=main --signal=KILL "$UNIT"
  exit
}

# One line: "<kind> <text>". Kinds: ok, wait, silent, scheduler, fault. The key is read from the data folder here, so it never shows in a process list.
# With "port" it only looks who holds the port, and says nothing when that is the server or nobody.
probe() {
  python3 -I - "$@" <<'PY'
import hashlib, hmac, http.client, json, os, pwd, secrets, sys

port = int(os.environ.get("PORT") or 4000)
root = os.environ["BOATHOUSE_DATA_ROOT"]

def say(kind, text=""):
    print(kind, " ".join(str(text).split())[:300])
    raise SystemExit

def get(path):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=8)
    try:
        c.request("GET", path)
        r = c.getresponse()
        body = r.read(1 << 20)
        try:
            return r.status, json.loads(body)
        except ValueError:
            return r.status, None
    finally:
        c.close()

for table in ("/proc/net/tcp", "/proc/net/tcp6"):
    try:
        rows = open(table).read().splitlines()[1:]
    except OSError:
        continue
    for row in map(str.split, rows):
        if row[3] == "0A" and int(row[1].rsplit(":", 1)[1], 16) == port and int(row[7]) != os.getuid():
            try:
                who = pwd.getpwuid(int(row[7])).pw_name
            except KeyError:
                who = "number " + row[7]
            say("fault", f"port {port} is held by the account {who}, not by the server")
if sys.argv[1:] == ["port"]:
    raise SystemExit

nonce = secrets.token_hex(16)
try:
    status, health = get("/health?proof=" + nonce)
except (OSError, http.client.HTTPException):
    say("silent", f"nothing answers on port {port}")
try:
    with open(os.path.join(root, "cli.json")) as f:
        key = json.load(f)["token"]
except (OSError, ValueError, KeyError):
    say("fault", "cannot read cli.json in the data folder, so it is not clear who answers")
want = hmac.new(key.encode(), f"tabs-health:{port}:{nonce}".encode(), hashlib.sha256).hexdigest()
got = health.get("proof") if isinstance(health, dict) else None
if not (isinstance(got, str) and hmac.compare_digest(got, want)):
    say("fault", f"what answers on port {port} is not the server that owns the data folder")

try:
    status, ready = get("/ready")
except (OSError, http.client.HTTPException):
    say("silent", "/ready does not answer")
if status not in (200, 503) or not isinstance(ready, dict):
    v = os.statvfs(root)
    if v.f_bavail < v.f_blocks * 0.03:
        say("fault", "the disk is full")
    say("ok", "it answers (this release has no /ready)")
state = ready.get("state") or "running"
if status == 200 or state == "stopping":
    say("ok", state)
if state in ("starting", "migrating", "hold"):
    say("wait", state)
reasons = [(str(r.get("id") or r.get("text") or ""), str(r.get("text") or r.get("id") or "")) if isinstance(r, dict) else (str(r), str(r)) for r in ready.get("reasons") or []]
text = "; ".join(t for _, t in reasons) or "it says it is not ready"
# Only when it is the one complaint: a full disk stops the scheduler too, and a restart does not empty it.
if len(reasons) == 1 and reasons[0][0].lower().startswith("scheduler"):
    say("scheduler", text)
say("fault", text)
PY
}

# The address is a secret (whoever has it can keep the check quiet), so curl reads it from its input.
ping() {
  [ -n "${HEALTH_PING_URL:-}" ] || return 0
  printf 'url = "%s%s"\n' "$HEALTH_PING_URL" "$1" | curl -K - -fsS -m 8 --retry 1 -o /dev/null 2>/dev/null || echo 'The outside health check could not be reached.' >&2
}

# A server that ends right after its start is "activating" for most of the time (RestartSec) and "active" for the rest. Both look like a start that takes long.
# systemd counts its own restarts from the last start by hand. More of them than at the check before: it ended by itself since then.
starting() {
  local held times
  times=$(ctl show -p NRestarts --value "$UNIT")
  [[ $(ctl show -p SubState --value "$UNIT") == auto-restart* ]] || [ "${times:-0}" -gt "$(count restarts)" ] || { echo 'wait it is starting'; return; }
  held=$(probe port)
  echo "${held:-fault the server keeps stopping, and is started again each time (${times:-0} so far); \"sudo tabs-server logs\" says why}"
}

judge() {
  local active since up found name minutes
  read -r found name minutes <<<"$(marker)"
  case $found in
    fresh) echo "ok $name is on"; return ;;
    old) echo "fault the marker \"$name\" has been there for $minutes minutes; remove $RUN/$name if no update is running"; return ;;
  esac
  active=$(ctl show -p ActiveState --value "$UNIT")
  case $active in
    deactivating) echo 'ok it is stopping and waits for running turns'; return ;;
    activating) starting; return ;;
    active | reloading) ;;
    *) echo "fault the service is off ($active); it was stopped by hand or could not start"; return ;; # never started from here: a server that was replaced must stay off
  esac
  [ "$(ctl is-active tabs-firewall@guard.service)" = active ] || { echo 'fault the firewall is not loaded'; return; }
  set -- "$(probe)"
  case $1 in
    silent*)
      since=$(ctl show -p ActiveEnterTimestampMonotonic --value "$UNIT")
      up=$(($(cut -d. -f1 /proc/uptime) - ${since:-0} / 1000000))
      if [ "$up" -lt "$START_GRACE" ]; then starting; return; fi
      ;;
    '') echo 'fault the check itself failed'; return ;;
  esac
  echo "$1"
}

check() {
  local line kind restarts bad fails code=0
  mkdir -p "$STATE"
  line=$(judge)
  restarts=$(ctl show -p NRestarts --value "$UNIT")
  echo "${restarts:-0}" >"$STATE/restarts"
  kind=${line%% *}
  if [ "$kind" = ok ]; then
    rm -f "$STATE/bad" "$STATE/fails"
    echo "$line"
    ping ''
    exit 0
  fi
  bad=$(($(count bad) + 1))
  echo "$bad" >"$STATE/bad"
  case $kind in
    silent | scheduler)
      fails=$(($(count fails) + 1))
      if [ "$fails" -ge "$BAD_CHECKS" ] && { [ ! -e "$STATE/asked" ] || [ "$(age "$STATE/asked")" -ge "$RESTART_EVERY" ]; }; then
        touch "$STATE/asked"
        fails=0
        code=$([ "$kind" = silent ] && echo 10 || echo 11)
      fi
      echo "$fails" >"$STATE/fails"
      ;;
    *) rm -f "$STATE/fails" ;;
  esac
  echo "$line (check $bad in a row)"
  [ "$bad" -lt "$REPORT_AFTER" ] || ping /fail
  exit "$code"
}

case ${1:-} in
  '') check ;;
  --restart) restart ;;
  --show) judge ;; # for tabs-server doctor: counts and calls nothing
  *) echo "Unknown option $1" >&2; exit 2 ;;
esac
