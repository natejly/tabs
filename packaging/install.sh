#!/bin/sh
# Installs the `tabs` command (no app): curl -fsSL <release>/install.sh | sh
# UNVERIFIED: no release has published tabs-cli.mjs yet (the repository is private and the release workflow has never run).
# Needs Node 22. Puts the command in ~/.local/bin/tabs and its file in ~/.local/share/tabs. TABS_VERSION=v1.2.3 picks a release; TABS_BASE overrides the download address.
set -eu
base=${TABS_BASE:-https://github.com/natejly/tabs/releases/${TABS_VERSION:+download/$TABS_VERSION}${TABS_VERSION:-latest/download}}
share=${XDG_DATA_HOME:-$HOME/.local/share}/tabs
bin=$HOME/.local/bin
command -v node >/dev/null 2>&1 || { echo "Node 22 is needed (https://nodejs.org, or: nvm install 22)." >&2; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || { echo "Node 22 or newer is needed; this is $(node -v)." >&2; exit 1; }
mkdir -p "$share" "$bin"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
curl -fsSL "$base/tabs-cli.mjs" -o "$tmp/tabs-cli.mjs"
curl -fsSL "$base/tabs-cli.mjs.sha256" -o "$tmp/tabs-cli.mjs.sha256"
want=$(cut -d' ' -f1 "$tmp/tabs-cli.mjs.sha256")
got=$(node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$tmp/tabs-cli.mjs")
[ "$want" = "$got" ] || { echo "The download does not match its checksum. Nothing was installed." >&2; exit 1; }
if [ -e "$bin/tabs" ] && ! grep -q 'tabs-cli-shim' "$bin/tabs" 2>/dev/null; then echo "$bin/tabs exists and is not Tabs's. Move it away first." >&2; exit 1; fi
mv "$tmp/tabs-cli.mjs" "$share/tabs-cli.mjs"
printf '#!/bin/sh\n# tabs-cli-shim (managed by Tabs)\nexec node %s "$@"\n' "'$share/tabs-cli.mjs'" > "$bin/tabs"
chmod 755 "$bin/tabs"
echo "Installed $bin/tabs"
case ":$PATH:" in *":$bin:"*) ;; *) echo "Add it to your PATH:  export PATH=\"$bin:\$PATH\"" ;; esac
