# Boathouse on your iPhone: setup

Everything here runs on your Mac, in `ios/` of your checkout. You need Xcode, Tailscale on both the Mac and the iPhone (same tailnet), a USB cable, and the Boathouse server running on the Mac.

## 1. One-time: Xcode and your free Apple ID

1. Open Xcode › Settings › Accounts, click **+**, then **Apple ID**, and sign in. A "Personal Team" appears under your name.
2. Open `ios/Boathouse.xcodeproj` in Xcode once. Select the **Boathouse** target, open **Signing & Capabilities**, keep "Automatically manage signing" on, and set **Team** to *Your Name (Personal Team)*.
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
cd ios
TEAM_ID=<your 10-char team id> BUNDLE_ID=com.natejly.boathouse ./install.sh
```

The script builds a Release app signed for your Personal Team and installs it on the plugged-in iPhone.

The first time only, on the iPhone, open Settings › General › **VPN & Device Management**, tap your Apple ID under Developer App, then tap **Trust**.

Free-team builds stop opening after 7 days. Plug in and run the same command again. Re-installing over the old app keeps the pairing and the cached chats.

Free-team limits: at most 3 sideloaded apps on the phone, and 10 new app ids per week.

## 4. Pair the phone (computer, then phone)

Tailscale must be on and signed in to the same account on both. No certificate is needed: Tailscale encrypts the connection.

1. On the computer, open Tabs: **Settings > Serving > Add a phone**. If it says your phone cannot reach this computer yet, press **Turn on access**. The server then also listens on this computer's Tailscale address, and nowhere else. Never use `tailscale funnel`, which would make the server public.
2. On the iPhone, open Tabs, tap **Scan the QR code** and scan it. The code is good for 5 minutes and works once. The phone gets its own device token and keeps it in the Keychain. The computer's owner token never leaves the computer.
   To type it instead, open **Enter a code instead** on both and type the address and code the computer shows. A typed code gives limited access (chat and reading); the QR code gives full control.
3. Turn on notifications by getting the phone's ntfy topic:
   ```sh
   TOKEN=$(python3 -c "import json,os;print(json.load(open(os.path.expanduser('~/.boathouse/server.json')))['token'])")
   curl -s http://127.0.0.1:4000/api/devices/phone -H "Authorization: Bearer $TOKEN"
   ```
   In the ntfy app, tap **+**, keep the server as `ntfy.sh`, and paste the `topic` value. Every notification just says "Check Boathouse". Tapping it opens the card in the app, and the details load over Tailscale.

## 5. Day to day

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

App Transport Security allows plain http to `*.ts.net` and to Tailscale's own numbers (100.64.0.0/10, which needs iOS 17). The app enforces the same rule everywhere (`PairingInput.isAllowed`): https anywhere, plain http only to this device or Tailscale. The pairing code carries the computer's Tailscale name. A phone build from before the range was added refuses the bare number, so use the name there.
