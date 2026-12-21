# P78 SSH-managed environments and remote server update (full pass)

Branch feat/parity-p78 (no earlier PR existed). Code in packages/server/src/plugins/sshenv (new plugin), packages/daemon/src/update.ts, renderer plugins/sshenv. See docs/ssh-environments.md.

## Rows built
- remote-devices-18 Desktop-managed SSH environments: host discovery (ssh config with Include, known_hosts), add by alias with user and port, host check, runtime bundle upload, reverse tunnel with reconnect backoff, pairing and verify, background service or daemon start, ControlMaster reuse for add and update commands, a server the launcher did not start is left alone on removal (only the daemon it started is stopped).
- remote-devices-53 Update a remote server from a client: Update button with stages (downloading, installing, resuming, verifying), trial restart and rollback to `prev`, "Update available" badge from the runtime hash; `boathouse-daemon update` for checkout daemons with rollback.
- desktop-shell-52 Desktop-side connectivity prompts: password and host-key prompt dialog with 3 minute countdown (askpass broker), SSH host discovery, forwarding a remote port to this computer. Network access and Tailscale switches already existed (main/tailscale.ts, backends, localserving).

## Left out
- desktop-shell-52 (WSL backend selection): reason 2, wsl.exe and WSL exist only on Windows; Tabs ships for macOS (remote-devices-19 is not_applicable in t3/remote-devices.gaps.md, docs/shipping.md has no Windows build). Workaround tried: none possible, nothing to detect on macOS.

## Settings added
- plugins.sshenv.enabled (default off). Registry row devices.ssh on the Connections page (scope mac).

## QA later
- Real host: add by alias with key auth, then a password host (prompt dialog), host-key confirm, tunnel survives sleep, Update and the forced-failure rollback, Remove, port forward.
- Check the relay: from the host, curl the tunnel port without a token must be refused (no owner access).
- Daemon bundle on the host: `~/.boathouse/runtime/current/boathouse-daemon status`, service install on Linux without a user systemd session falls back to --start.
- Typecheck: server, daemon, desktop web show no new errors. Pre-existing failures seen: contract.test (mcp declares gate), registry label test, ModelSelect typing.
