# P57 Dev servers list and remote localhost: rest (feat/parity-p57-rest)

First pass (#1561, merged) built browser-preview-07/08 (lsof scan, New tab Local servers, Stop). Code check: the code tab Details Servers section with per-session attribution already exists (claude-code/ports.ts).

## Rows built in this pass
- remote-devices-27: forward a linked server's dev-server port to this computer's localhost.
  - Host (devices/ports.ts): GET /api/mesh/ports lists the scanner's dev servers (port, process name, folder name only) to a linked server; WebSocket /api/mesh/tunnel/<port> pipes TCP to 127.0.0.1:<port>, only for a currently listed port, link token in the bearer subprotocol, browser Origin refused, 64 tunnels per peer, closes when the link is revoked.
  - Client (owner only): GET /api/mesh/remote-ports, POST /api/mesh/forward (listens on a free 127.0.0.1 port, one tunnel per connection), DELETE /api/mesh/forward/:id. Forwards live in memory and close when the plugin stops.
  - New tab: Local servers also lists linked servers' ports ("<server>:<port>"); click forwards and opens http://localhost:<port>; Unforward button.
- browser-preview-07 rest: the New tab Local servers list re-scans every 3 s while the page is open (T3 polls every 3 s).

## Left out
None.

## Settings
boathouse-browser `portForwarding` (select On/Off), default Off. Gate on the HOST: off lists and tunnels nothing. Labelled unverified (built against fakes, no real second server tested).

## QA later
Link two servers (Devices), turn Port forwarding on on the host, run `python3 -m http.server 8123` there, open New tab on the other: row appears, click opens the page through localhost; Unforward closes it; turn the setting off and rows vanish and tunnels are refused; revoke the link and open tunnels close. Unit tests: devices/ports.test.ts (loopback pipe through a WebSocket, gate and what leaves the host).
