# Boathouse on your iPhone: setup

Everything here runs on your Mac, in `app/ios/` of the checkout that has the `ios-app` branch. You need Xcode, Tailscale on both the Mac and the iPhone (same tailnet), a USB cable, and the Boathouse server running on the Mac.

## 1. One-time: Xcode and your free Apple ID

1. Open Xcode › Settings › Accounts, click **+**, then **Apple ID**, and sign in. A "Personal Team" appears under your name.
2. Open `app/ios/Boathouse.xcodeproj` in Xcode once. Select the **Boathouse** target, open **Signing & Capabilities**, keep "Automatically manage signing" on, and set **Team** to *Your Name (Personal Team)*.
3. If Xcode says the bundle id is taken, change it to something unique such as `com.<yourname>.boathouse`. Use the same value as `BUNDLE_ID` below (install.sh passes it as `BOATHOUSE_BUNDLE_ID`).
4. Find your Team ID, the 10-character `OU` value:
   ```sh
   security find-certificate -c "Apple Development" -p | openssl x509 -noout -subject
   ```
   If that finds nothing, press ⌘B in Xcode once with the iPhone selected as the run destination. Xcode then creates the certificate.

## 2. One-time: the iPhone

1. Plug the iPhone into the Mac, unlock it, and tap **Trust This Computer**.
2. On the iPhone, open Settings › Privacy & Security › **Developer Mode**, turn it on and restart. The switch only appears after Xcode has seen the phone once, so open Xcode › Window › Devices and Simulators with the phone connected.
3. Install **Tailscale** from the App Store and sign in to the same tailnet as the Mac.
4. Install **ntfy** from the App Store. You subscribe to your topic in step 5.

## 3. Build, sign and install (and re-sign every 7 days)

```sh
cd app/ios
TEAM_ID=<your 10-char team id> BUNDLE_ID=com.natejly.boathouse ./install.sh
```

The script builds a Release app signed for your Personal Team and installs it on the plugged-in iPhone.

The first time only, on the iPhone, open Settings › General › **VPN & Device Management**, tap your Apple ID under Developer App, then tap **Trust**.

Free-team builds stop opening after 7 days. Plug in and run the same command again. Re-installing over the old app keeps the pairing and the cached chats.

Free-team limits: at most 3 sideloaded apps on the phone, and 10 new app ids per week.

## 4. Expose the server on your tailnet (Mac)

The server stays on `127.0.0.1:4000`. Tailscale serve puts HTTPS in front of it for your tailnet only.

```sh
tailscale serve --bg 4000
tailscale serve status
```

If `tailscale` is not on your PATH, use `/Applications/Tailscale.app/Contents/MacOS/Tailscale` in its place. `serve status` prints your URL, `https://<mac-name>.<tailnet>.ts.net`. Never use `tailscale funnel`, which would make the server public.

Check it from the phone: open that URL in Safari over Tailscale and add `/health`.

## 5. Pair the phone (Mac, then phone)

1. On the Mac, ask the server for a pairing code. Put your serve URL in place of the placeholder:
   ```sh
   TOKEN=$(python3 -c "import json,os;print(json.load(open(os.path.expanduser('~/.boathouse/server.json')))['token'])")
   curl -s -X POST http://127.0.0.1:4000/api/devices/pair/start \
     -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
     -d '{"url":"https://<mac-name>.<tailnet>.ts.net","phone":true}'
   ```
   `"phone":true` is what lets the code pair an iPhone: the server no longer takes the phone's own word for what it is. The reply contains `"code":"123456"`. The code is good for 5 minutes, works once, and is burned after 3 wrong tries.
2. On the iPhone, open Boathouse, enter the serve URL and the 6-digit code, and tap Pair. The phone gets its own device token and keeps it in the Keychain. Your Mac's owner token never leaves the Mac.
3. Turn on notifications by getting the phone's ntfy topic:
   ```sh
   curl -s http://127.0.0.1:4000/api/devices/phone -H "Authorization: Bearer $TOKEN"
   ```
   In the ntfy app, tap **+**, keep the server as `ntfy.sh`, and paste the `topic` value. Every notification just says "Check Boathouse". Tapping it opens the card in the app, and the details load over Tailscale.

## 6. Day to day

- Keep Tailscale connected on the phone. The app banner says "Open Tailscale and connect" when it cannot reach the Mac.
- "Stop everything" in the app's settings sheet halts every Bot. **Resume only from the Mac.**
- To unpair a lost phone, run this on the Mac:
  ```sh
  curl -s http://127.0.0.1:4000/api/devices -H "Authorization: Bearer $TOKEN"     # find the id
  curl -s -X DELETE http://127.0.0.1:4000/api/devices/<id> -H "Authorization: Bearer $TOKEN"
  ```

## Troubleshooting

- **"Untrusted Developer" on launch:** do the step 3 trust step.
- **The app won't open after a week:** the build expired, so re-run `install.sh`.
- **`No profiles for 'com.…' were found`:** you are signed out of Xcode, or the bundle id is taken. Redo step 1 with a new `BUNDLE_ID`.
- **"This phone was unpaired":** the device was revoked. Pair again with a fresh code.
- **For developers:** `cd BoathouseKit && swift test` runs the logic tests on the Mac. The app UI tests need an iOS simulator runtime: `xcodebuild -downloadPlatform iOS`.

## Live Activity push (paid team only, unverified)

Apple push for Live Activities needs the `aps-environment` entitlement, which a free Apple ID cannot sign. Build with
`BOATHOUSE_ENTITLEMENTS=Boathouse/Resources/Boathouse.entitlements BOATHOUSE_LIVE_ACTIVITY_PUSH=YES`. Without the second setting the app starts
Live Activities that update only while it runs, and never asks Apple for a push token. The entitlement's environment is `BOATHOUSE_APS_ENVIRONMENT`: `development` in Debug, `production` in Release (App Store and TestFlight need production). The signed path is unverified.

## Network rules

App Transport Security allows local networking and plain http to `*.ts.net`. The app enforces one URL rule everywhere (`PairingInput.isAllowed`).
Plain http to a raw Tailscale IP (100.64.0.0/10) passes that rule, but ATS cannot except an IP range, so reach the server by its `.ts.net` name. The server lists its https `tailscale serve` name first, and the pairing screen warns when a raw tailnet IP is typed. Owner call open: keep this trade-off, or add the IP exception back with `NSAllowsArbitraryLoads` (weaker).
