# P93 Preview tunnel, port forwarding and terminal-opened pages (feat/parity-p93)

No first-round PR existed. P57 (#1561, #1720) had already built the dev-server list and the tunnel core (devices/ports.ts, `remote-devices-27`); this pass builds the three P93 rows on top of it.

## Rows built
- browser-preview-52 Port forwarding
  - Host setting `boathouse-browser > portForwarding` gains "Any port" (values off / on = dev servers only / any). With Any port a linked server may forward a typed port (1024 and up, 127.0.0.1 only). `devices/ports.ts`: `mayTunnel`, `anyPort`; `/api/mesh/ports` and `/api/mesh/remote-ports` report `any`.
  - New tab: typing `forward 8080` (or `fwd 8080`) lists the port on each linked server that allows it; click forwards and opens it, Cmd/Ctrl-click forwards and opens it in the system browser, rows of forwards have Copy address, Open in browser and Unforward. Forwards of typed ports stay listed under Local servers.
  - Command palette (`plugins/boathouse-browser/palette.ts`): "Forwarded ports: forward a port…" (opens a New tab with `forward ` filled), forward / open / copy address / stop for each port and forward.
- browser-preview-51 Remote localhost on the desktop (preview tunnel)
  - Tab menu: a page on localhost gets "Move to <linked server>" (forwards the same port, loads it through the local forward, closes the old tab) and a forwarded page gets "Move to this computer" (same port number on this computer). `lib/previewTunnel.ts`.
  - The tunnel itself is P57's; the host setting `portForwarding: Off` turns it off.
- browser-preview-20 Pages opened by terminal commands
  - New setting `boathouse-browser > terminalBrowserShim` (default Off). On: a new plain terminal on a Linux server gets `BROWSER=<dataRoot>/bin/tabs-open`; a terminal on a linked computer asks its daemon (marker `TABS_BROWSER_SHIM=1`) to write the shim under its temp folder and set BROWSER there (Linux only; macOS keeps `open`).
  - The shim prints `ESC ] 7777 ; open ; <url> BEL`; the terminal view (`TermView` `onOpenPage`) opens the address like a clicked link (Settings "Open links in"), never from replayed history or a watch-only view. No token or server address travels. `protocol/src/browsershim.ts`, `claude-code/browsershim.ts`, `daemon/src/browsershim.ts`.
  - `tabs browser open <url>` (P64) already existed for a shell that can reach the server.

## Left out
None.

## Settings
- `boathouse-browser.portForwarding`: Off (default) / Dev servers only / Any port.
- `boathouse-browser.terminalBrowserShim`: Off (default) / On.

## QA later (all built against fakes, unverified)
Link two servers, set Port forwarding to Any port on the host, run `python3 -m http.server 8123` there. On the other: New tab, type `forward 8123`, click; Cmd-click; Copy address; Unforward. Same from Cmd+K. Open a localhost page, tab menu Move to <server> and back. Set terminalBrowserShim On, open a terminal on a Linux box or paired Linux computer, run `$BROWSER https://example.com` and see a tab; run it on macOS and see no BROWSER.
