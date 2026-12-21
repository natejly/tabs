# P60 Connection diagnostics and environments page (full pass)

Built (branch feat/parity-p60): remote-devices-07, remote-devices-12, remote-devices-16, settings-misc-28.
- remote-devices-07: Check connection per server (tailnet, /health, token, linked computers), copyable report with trace id, no token in the text (main/connection.ts diagnose, IPC desktop:diagnoseBackend).
- remote-devices-12: ordered extra addresses per server (backends.ts routes, cleanRoutes validation, max 6), latency race at launch (raceRoutes, 50 ms slack keeps the preferred address), Addresses dialog with reorder and Test speed.
- remote-devices-16: Environments section with map, pin-to-top, per-machine MCP URL with copy.
- settings-misc-28: Environments row registered on the Serving (backends) Settings page as health.environments.

Left out: none.
Settings added: none with server defaults; per-server routes and pinned live in the desktop's backends file (default none).
QA later: Check connection against a real paired server and a down one; save two addresses and relaunch; MCP URL points at /mcp; pin order; Electron untested. Typecheck: protocol clean, desktop only the existing ModelSelect.tsx error (in baseline). Unit tests: connection.test.ts 17 pass.
Note: check-from-the-host "can other devices reach this host" is covered by the Check connection chain from the desktop side only.
