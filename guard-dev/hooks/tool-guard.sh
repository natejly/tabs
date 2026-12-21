#!/bin/sh
# tool-guard launcher: runs tool-guard.mjs with the first Node.js it can find.
# The hook payload arrives on stdin and goes straight through to the guard.
# Exit 0 = allow, exit 2 = block (the reason is printed on stderr).
# Any other exit of the guard (a crash, a kill, a missing file) is turned into a block (fail closed).
case "$0" in
  */*) guard_dir=${0%/*} ;;
  *) guard_dir=. ;;
esac
guard_dir=$(cd "$guard_dir" 2>/dev/null && pwd) || guard_dir=.
for node_bin in /usr/local/bin/node /opt/homebrew/bin/node "$HOME/.nvm/versions/node/v22.23.5/bin/node" /Users/natejly/.nvm/versions/node/v22.23.5/bin/node; do
  if [ -x "$node_bin" ]; then
    "$node_bin" "$guard_dir/tool-guard.mjs"
    code=$?
    if [ "$code" -eq 0 ] || [ "$code" -eq 2 ]; then
      exit "$code"
    fi
    echo "BLOCKED by tool-guard [guard-error]: the guard stopped unexpectedly (exit $code), so the command is blocked. Try again; if it keeps happening, ask the owner." >&2
    exit 2
  fi
done
echo "BLOCKED by tool-guard [no-node]: no Node.js found to run the guard." >&2
exit 2
