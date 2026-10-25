#!/usr/bin/env bash
# Build Boathouse for your Apple ID's personal team and install it on the plugged-in iPhone.
# Free-team builds expire after 7 days: run this again to re-sign (the Keychain pairing and cache survive).
#   TEAM_ID=ABCDE12345 ./install.sh        (or ./install.sh ABCDE12345)
# Optional env: BUNDLE_ID (default com.natejly.boathouse), DEVICE (devicectl device id or name).
set -euo pipefail
cd "$(dirname "$0")"

TEAM_ID="${1:-${TEAM_ID:-}}"
BUNDLE_ID="${BUNDLE_ID:-com.natejly.boathouse}"
if [ -z "$TEAM_ID" ]; then
  echo "error: set TEAM_ID (your Apple Developer Team ID; Xcode > Settings > Accounts > Personal Team) or pass it as the first argument." >&2
  exit 2
fi

if command -v xcodegen >/dev/null 2>&1; then
  echo "==> Generating Boathouse.xcodeproj"
  xcodegen generate
else
  echo "==> xcodegen not found; using the committed Boathouse.xcodeproj"
fi

echo "==> Building (Release, team $TEAM_ID, bundle id $BUNDLE_ID)"
xcodebuild -project Boathouse.xcodeproj -scheme Boathouse -configuration Release \
  -destination 'generic/platform=iOS' -allowProvisioningUpdates \
  DEVELOPMENT_TEAM="$TEAM_ID" PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE_ID" \
  -derivedDataPath build build

APP="build/Build/Products/Release-iphoneos/Boathouse.app"
[ -d "$APP" ] || { echo "error: build finished but $APP is missing." >&2; exit 1; }

DEVICE="${DEVICE:-}"
if [ -z "$DEVICE" ]; then
  echo "==> Looking for a connected iPhone"
  JSON="$(mktemp)"
  xcrun devicectl list devices --json-output "$JSON" >/dev/null
  DEVICE="$(/usr/bin/python3 - "$JSON" <<'PY'
import json, sys
devs = json.load(open(sys.argv[1])).get("result", {}).get("devices", [])
# A physical iPhone that is connected right now; never a paired-but-disconnected iPad or a simulator.
def ok(d, need_phone):
    hw = d.get("hardwareProperties", {}); conn = d.get("connectionProperties", {})
    if hw.get("platform") != "iOS" or hw.get("reality") != "physical": return False
    if conn.get("tunnelState") != "connected": return False
    return (hw.get("deviceType") == "iPhone") if need_phone else True
pick = next((d for d in devs if ok(d, True)), None) or next((d for d in devs if ok(d, False)), None)
if pick: print(pick.get("identifier"))
PY
)"
  rm -f "$JSON"
fi
if [ -z "$DEVICE" ]; then
  echo "error: no connected iPhone found. Plug it in, unlock it, trust this Mac, enable Developer Mode, or set DEVICE=<id>." >&2
  exit 1
fi

echo "==> Installing on device $DEVICE ($(xcrun devicectl list devices 2>/dev/null | grep -F "$DEVICE" | awk -F'   +' '{print $1}'))"
xcrun devicectl device install app --device "$DEVICE" "$APP"
echo "==> Done. First time only: Settings > General > VPN & Device Management > trust your developer certificate."
