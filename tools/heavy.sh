#!/bin/sh
# heavy.sh v2: run a heavy command (typecheck, build, tests, Electron) under a machine-wide
# slot cap that also looks at free memory, so many agents sharing this Mac do not swamp it.
#   usage: [settings] sh heavy.sh <cmd...>      sh heavy.sh --status
# A slot is a directory $DIR/slotN holding its owner's pid; a slot whose owner is dead is reclaimed.
# slot1 is taken whenever free (work never stalls); slots 2..cap also need the memory gate:
#   pressure level 1, free memory % >= threshold, and HEAVY_STAGGER seconds since the last admission.
# Settings (environment, or a file in $DIR where noted):
#   HEAVY_DIR              state folder (default: .heavy next to this script)
#   $DIR/max               positive integer: slot cap for every job, re-read each pass; wins over HEAVY_SLOTS
#   HEAVY_SLOTS            slot cap when $DIR/max is absent (default 2)
#   $DIR/minfree           free-memory % threshold, wins over HEAVY_MIN_FREE_PCT
#   HEAVY_MIN_FREE_PCT     threshold when $DIR/minfree is absent (default 35)
#   HEAVY_STAGGER          seconds between admissions of slots 2..cap (default 30); time kept in $DIR/last
#   HEAVY_LOW=1            low priority: takes no slot while a normal job waits ($DIR/wait/<pid>)
#   HEAVY_VITEST_WORKERS   value for VITEST_MAX_WORKERS if that is unset (default 3)
#   HEAVY_POLL             seconds between passes of the wait loop (default 5)
#   HEAVY_FAKE_FREE_PCT, HEAVY_FAKE_PRESSURE   tests only: replace the two sysctl readings
# Slots are taken with mkdir (atomic); admission to slots 2..cap runs under the $DIR/admit lock.
DIR="${HEAVY_DIR:-$(cd "$(dirname "$0")" && pwd)/.heavy}"

cap() { n=$(cat "$DIR/max" 2>/dev/null); case $n in ''|*[!0-9]*|0*) n=${HEAVY_SLOTS:-2};; esac; echo "$n"; }
minfree() { n=$(cat "$DIR/minfree" 2>/dev/null); case $n in ''|*[!0-9]*) n=${HEAVY_MIN_FREE_PCT:-35};; esac; echo "$n"; }
freepct() { echo "${HEAVY_FAKE_FREE_PCT:-$(sysctl -n kern.memorystatus_level 2>/dev/null || echo 100)}"; }
pressure() { echo "${HEAVY_FAKE_PRESSURE:-$(sysctl -n kern.memorystatus_vm_pressure_level 2>/dev/null || echo 1)}"; }

if [ "$1" = --status ]; then
  echo "cap: $(cap)"
  for s in "$DIR"/slot*; do
    [ -d "$s" ] || continue
    p=$(cat "$s/pid" 2>/dev/null)
    if [ -n "$p" ] && kill -0 "$p" 2>/dev/null; then
      echo "${s##*/}: pid $p elapsed $(ps -o etime= -p "$p" 2>/dev/null | tr -d ' ') $(ps -o command= -p "$p" 2>/dev/null | cut -c1-100)"
    else echo "${s##*/}: free (stale or starting)"; fi
  done
  w=0
  for f in "$DIR"/wait/*; do [ -e "$f" ] && kill -0 "${f##*/}" 2>/dev/null && w=$((w + 1)); done
  echo "waiting: $w"
  echo "memory free: $(freepct)%  pressure level: $(pressure)  threshold: $(minfree)%"
  exit 0
fi

mkdir -p "$DIR"
slot=; child=; W="$DIR/wait/$$"; why=; shown=
trap 'rm -f "$W"; [ -z "$slot" ] || rm -rf "$slot"; [ -z "$locked" ] || rm -rf "$DIR/admit"' EXIT
trap '[ -z "$child" ] || kill "$child" 2>/dev/null; exit 143' INT TERM

# try i: take slot i (reclaiming it first if its owner is dead); sets $slot on success
try() {
  s="$DIR/slot$1"
  if ! mkdir "$s" 2>/dev/null; then
    p=$(cat "$s/pid" 2>/dev/null)
    if [ -n "$p" ] && ! kill -0 "$p" 2>/dev/null && mv "$s" "$s.dead.$$" 2>/dev/null; then
      rm -rf "$s.dead.$$"; mkdir "$s" 2>/dev/null || return 1
    else return 1; fi
  fi
  echo $$ > "$s/pid"; slot="$s"
}

# lock/unlock: one job at a time runs the gate and takes slots 2..cap, so the stagger holds
locked=
lock() {
  if ! mkdir "$DIR/admit" 2>/dev/null; then
    p=$(cat "$DIR/admit/pid" 2>/dev/null)
    if [ -n "$p" ] && ! kill -0 "$p" 2>/dev/null && mv "$DIR/admit" "$DIR/admit.dead.$$" 2>/dev/null; then
      rm -rf "$DIR/admit.dead.$$"; mkdir "$DIR/admit" 2>/dev/null || return 1
    else return 1; fi
  fi
  echo $$ > "$DIR/admit/pid"; locked=1
}
unlock() { [ -z "$locked" ] || rm -rf "$DIR/admit"; locked=; }

# gate: sets $g empty when slots 2..cap may be admitted now, else the reason (and $key)
gate() {
  pl=$(pressure); fp=$(freepct); mf=$(minfree); now=$(date +%s)
  last=$(cat "$DIR/last" 2>/dev/null); case $last in ''|*[!0-9]*) last=0;; esac
  st=${HEAVY_STAGGER:-30}
  g=
  if [ "$pl" != 1 ]; then key=pressure; g="pressure not normal (level $pl)"
  elif [ "$fp" -lt "$mf" ]; then key=memory; g="memory free $fp% below $mf%"
  elif [ $((now - last)) -lt "$st" ]; then key=stagger; g="stagger: next admission in $((st - now + last))s"
  fi
}

while [ -z "$slot" ]; do
  if [ "${HEAVY_LOW:-}" = 1 ]; then
    for f in "$DIR"/wait/*; do
      [ -e "$f" ] || continue
      kill -0 "${f##*/}" 2>/dev/null || rm -f "$f"
    done
    if [ -n "$(ls "$DIR/wait" 2>/dev/null)" ]; then key=low; why="low priority: normal job waiting"; sleep "${HEAVY_POLL:-5}"; continue; fi
  fi
  N=$(cap); key=cap; why="cap reached ($N slots busy)"
  try 1 || {
    if [ "$N" -gt 1 ]; then
      lock || { key=stagger; why="stagger: another job is being admitted"; continue_wait=1; }
      if [ -n "$continue_wait" ]; then continue_wait=
      elif gate; [ -z "$g" ]; then
        i=2; while [ "$i" -le "$N" ] && [ -z "$slot" ]; do try "$i"; i=$((i + 1)); done
        [ -z "$slot" ] || date +%s > "$DIR/last"
        unlock
      else
        unlock
        b=0; i=2; while [ "$i" -le "$N" ]; do [ -d "$DIR/slot$i" ] && b=$((b + 1)); i=$((i + 1)); done
        if [ "$b" -lt $((N - 1)) ]; then why="$g"; else key=cap; fi
      fi
    fi
  }
  if [ -n "$slot" ]; then date +%s > "$DIR/last"; break; fi
  [ "${HEAVY_LOW:-}" = 1 ] || { mkdir -p "$DIR/wait"; echo $$ > "$W"; }
  [ "$key" = "$shown" ] || { echo "heavy.sh: waiting, $why" >&2; shown=$key; }
  sleep "${HEAVY_POLL:-5}"
done
rm -f "$W"
[ -n "${VITEST_MAX_WORKERS:-}" ] || export VITEST_MAX_WORKERS="${HEAVY_VITEST_WORKERS:-3}"
nice -n 10 "$@" <&0 &
child=$!
wait "$child"
rc=$?
child=
exit "$rc"
