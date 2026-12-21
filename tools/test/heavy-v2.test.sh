#!/bin/sh
# Tests for heavy.sh v2. usage: [HEAVY_SH=path] sh heavy-v2.test.sh
# Every test uses a fresh temp HEAVY_DIR; the live .heavy folder is never touched.
H="${HEAVY_SH:-$(cd "$(dirname "$0")/.." && pwd)/heavy.sh}"
V1="${HEAVY_V1:-}"
PASS=0; FAIL=0; PIDS=
export HEAVY_POLL=0.3 HEAVY_STAGGER=0 HEAVY_FAKE_FREE_PCT=80 HEAVY_FAKE_PRESSURE=1
unset HEAVY_SLOTS HEAVY_MIN_FREE_PCT HEAVY_LOW VITEST_MAX_WORKERS

ok() { PASS=$((PASS + 1)); echo "ok   $1"; }
bad() { FAIL=$((FAIL + 1)); echo "FAIL $1 ($2)"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "got '$2' want '$3'"; fi; }
newdir() { mktemp -d "${TMPDIR:-/tmp}/heavytest.XXXXXX"; }
# running D: number of slot directories whose owner is alive
running() { n=0; for s in "$1"/slot*; do [ -d "$s" ] || continue; p=$(cat "$s/pid" 2>/dev/null); [ -n "$p" ] && kill -0 "$p" 2>/dev/null && n=$((n + 1)); done; echo $n; }
# startjobs D COUNT SECS: start COUNT sleep jobs through heavy.sh, remember pids
startjobs() { i=0; while [ "$i" -lt "$2" ]; do sh "$H" sleep "$3" >/dev/null 2>"$1/err.$i" & PIDS="$PIDS $!"; i=$((i + 1)); done; }
# (assignments written before a function call leak in /bin/sh, so cleanup restores the defaults)
cleanup() {
  for p in $PIDS; do kill "$p" 2>/dev/null; done; PIDS=; sleep 0.5
  export HEAVY_STAGGER=0 HEAVY_FAKE_FREE_PCT=80 HEAVY_FAKE_PRESSURE=1; unset HEAVY_DIR HEAVY_SLOTS
}

# 1. cap from the max file, else HEAVY_SLOTS
D=$(newdir); echo 1 > "$D/max"; HEAVY_DIR=$D HEAVY_SLOTS=3 startjobs "$D" 3 6; sleep 2
check "1a max file (1) beats HEAVY_SLOTS=3" "$(running "$D")" 1; cleanup
D=$(newdir); HEAVY_DIR=$D HEAVY_SLOTS=2 startjobs "$D" 3 6; sleep 2
check "1b no max file: HEAVY_SLOTS=2 gives 2" "$(running "$D")" 2; cleanup
D=$(newdir); echo 3 > "$D/max"; HEAVY_DIR=$D HEAVY_SLOTS=1 startjobs "$D" 4 6; sleep 2
check "1c max file (3) beats HEAVY_SLOTS=1" "$(running "$D")" 3
echo 4 > "$D/max"; sleep 1.5
check "1d max file re-read while jobs wait" "$(running "$D")" 4; cleanup

# 2. memory gate
D=$(newdir); echo 3 > "$D/max"; HEAVY_FAKE_FREE_PCT=20 HEAVY_DIR=$D startjobs "$D" 3 6; sleep 2
check "2a free 20% < 35: one job" "$(running "$D")" 1
grep -q "memory free 20% below 35%" "$D"/err.* && ok "2b wait reason names memory" || bad "2b wait reason names memory" "$(cat "$D"/err.*)"
cleanup
D=$(newdir); echo 3 > "$D/max"; HEAVY_FAKE_FREE_PCT=80 HEAVY_DIR=$D startjobs "$D" 3 6; sleep 2
check "2c free 80%: up to cap (3)" "$(running "$D")" 3; cleanup
D=$(newdir); echo 3 > "$D/max"; echo 90 > "$D/minfree"; HEAVY_DIR=$D startjobs "$D" 3 6; sleep 2
check "2d minfree file (90) beats default" "$(running "$D")" 1; cleanup

# 3. pressure
D=$(newdir); echo 3 > "$D/max"; HEAVY_FAKE_PRESSURE=2 HEAVY_DIR=$D startjobs "$D" 3 6; sleep 2
check "3a pressure 2: slot1 only" "$(running "$D")" 1
[ -d "$D/slot1" ] && ok "3b the one running job holds slot1" || bad "3b slot1" "missing"
grep -q "pressure not normal" "$D"/err.* && ok "3c wait reason names pressure" || bad "3c pressure reason" "none"
cleanup

# 4. stagger
D=$(newdir); echo 3 > "$D/max"; HEAVY_STAGGER=4 HEAVY_DIR=$D startjobs "$D" 3 20; sleep 2
check "4a stagger: 1 running at 2s" "$(running "$D")" 1
sleep 3.5; check "4b stagger: 2 running at ~5.5s" "$(running "$D")" 2
sleep 4; check "4c stagger: 3 running at ~9.5s" "$(running "$D")" 3
grep -q "stagger" "$D"/err.* && ok "4d wait reason names stagger" || bad "4d stagger reason" "none"; cleanup

# 5. dead slot reclaimed
D=$(newdir); sleep 0 & dead=$!; wait $dead; mkdir "$D/slot1"; echo "$dead" > "$D/slot1/pid"
HEAVY_DIR=$D sh "$H" touch "$D/ran" 2>/dev/null &
sleep 2; [ -e "$D/ran" ] && ok "5 dead slot1 reclaimed, job ran" || bad "5 dead slot" "job did not run"; cleanup

# 6. HEAVY_LOW does not take a slot while a normal job waits
D=$(newdir); mkdir "$D/wait"; sleep 30 & wp=$!; echo $wp > "$D/wait/$wp"
HEAVY_LOW=1 HEAVY_DIR=$D sh "$H" touch "$D/lowran" 2>/dev/null & PIDS="$PIDS $!"
sleep 2; [ -e "$D/lowran" ] && bad "6a low job ran while a normal job waited" "ran" || ok "6a low job waits for a normal waiter"
kill $wp; sleep 2; [ -e "$D/lowran" ] && ok "6b low job runs once the waiter is gone" || bad "6b low job" "never ran"; cleanup

# 7. v1 and v2 share one folder, never the same slot
if [ -z "$V1" ]; then V1=$(newdir)/heavy-v1.sh; cp "$(cd "$(dirname "$0")/.." && pwd)/heavy.sh" "$V1"; fi
D=$(newdir); echo 3 > "$D/max"; max=0; dup=0
HEAVY_DIR=$D HEAVY_SLOTS=3 sh "$V1" sleep 4 2>/dev/null & PIDS="$PIDS $!"
HEAVY_DIR=$D HEAVY_SLOTS=3 sh "$V1" sleep 4 2>/dev/null & PIDS="$PIDS $!"
HEAVY_DIR=$D startjobs "$D" 3 4
t=0; while [ $t -lt 20 ]; do
  n=$(running "$D"); [ "$n" -gt "$max" ] && max=$n
  pl=$(for s in "$D"/slot*; do cat "$s/pid" 2>/dev/null; done | sort | uniq -d)
  [ -n "$pl" ] && dup=1
  sleep 0.3; t=$((t + 1))
done
check "7a never more than 3 slots at once with v1+v2 mixed" "$max" 3
check "7b no pid in two slots" "$dup" 0; cleanup

# 8. vitest worker env
D=$(newdir)
HEAVY_DIR=$D sh "$H" sh -c "echo \$VITEST_MAX_WORKERS > $D/w1"; check "8a VITEST_MAX_WORKERS default 3" "$(cat "$D/w1")" 3
HEAVY_DIR=$D HEAVY_VITEST_WORKERS=5 sh "$H" sh -c "echo \$VITEST_MAX_WORKERS > $D/w2"; check "8b HEAVY_VITEST_WORKERS=5" "$(cat "$D/w2")" 5
HEAVY_DIR=$D VITEST_MAX_WORKERS=9 sh "$H" sh -c "echo \$VITEST_MAX_WORKERS > $D/w3"; check "8c preset value kept" "$(cat "$D/w3")" 9

# 9. release on normal exit, exit status, and TERM
D=$(newdir); HEAVY_DIR=$D sh "$H" true; check "9a slot released after normal exit" "$(ls "$D" | grep -c '^slot')" 0
HEAVY_DIR=$D sh "$H" false; check "9b exit status passed through" "$?" 1
HEAVY_DIR=$D sh "$H" sh -c "echo \$\$ > $D/child; sleep 30" 2>/dev/null & hp=$!
sleep 1.5; [ -d "$D/slot1" ] && ok "9c slot held while job runs" || bad "9c" "no slot1"
kill -TERM $hp; sleep 1.5
check "9d slot released after TERM" "$(ls "$D" | grep -c '^slot')" 0
kill -0 "$(cat "$D/child")" 2>/dev/null && bad "9e child killed on TERM" "still alive" || ok "9e child killed on TERM"

# 10. --status
D=$(newdir); echo 3 > "$D/max"; HEAVY_DIR=$D startjobs "$D" 4 6; sleep 1.5
out=$(HEAVY_DIR=$D sh "$H" --status); echo "$out" | sed 's/^/     /'
echo "$out" | grep -q '^cap: 3' && ok "10a status cap" || bad "10a" "$out"
echo "$out" | grep -q '^slot1: pid [0-9]* elapsed .* sh .*heavy' && ok "10b status busy slot" || bad "10b" "$out"
echo "$out" | grep -q '^waiting: 1' && ok "10c status waiting" || bad "10c" "$out"
echo "$out" | grep -q 'memory free: 80%  pressure level: 1  threshold: 35%' && ok "10d status memory line" || bad "10d" "$out"
cleanup

echo "passed $PASS failed $FAIL"
[ "$FAIL" = 0 ]
