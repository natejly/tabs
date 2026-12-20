# SSH environments (P78)

Settings > Connections > SSH environments. Off by default; the switch is `plugins.sshenv.enabled`. Owner on this Mac only (`ownerDirect`). Built against a fake ssh in tests; **not tried against a real host**.

- **Add**: pick a host from `~/.ssh/config` (Host aliases, Include) and `known_hosts`, or type one. Tabs checks the host (Linux or macOS, Node 22+, tar), bundles `packages/daemon` with esbuild (`BOATHOUSE_SSH_RUNTIME=<dir with cli.mjs and main.mjs>` overrides it for installs without esbuild), unpacks it into `~/.boathouse/runtime/current` on the host, opens a reverse tunnel (`ssh -R`) to a relay on this server, mints a device pairing code and runs `boathouse-daemon join` there (login service, else a plain background daemon).
- **Relay**: every tunnelled request gets an `x-forwarded-for` header, so the server never takes it for the Mac itself (loopback owner checks); a user on the host gets the same access as anyone on the network (a bearer token, or a pairing code).
- **Prompts**: ssh runs with `SSH_ASKPASS` pointing at a helper that asks this server (loopback, one-run secret); Settings shows the question (password, or "trust this host key?") with a 3 minute countdown. Reconnects after the first run are batch-only: a host that needs a password for the background tunnel shows "needs a key or agent".
- **Update**: builds the runtime again, swaps `current` for the new one (the old one stays as `prev`), restarts the daemon, and puts `prev` back when the host does not reconnect. `boathouse-daemon update` does the same for a daemon running from a git checkout (fast-forward, install, restart, `git reset --keep` back on failure).
- **Forward a port**: `ssh -L` from a free 127.0.0.1 port here to a port on the host.
- WSL: not built (no Windows build; `wsl.exe` does not exist on macOS).
