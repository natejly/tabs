# Features

What Tabs can do today is in the [user guide](guide/README.md). This page is the running list of what is planned for later and why. Specs for features in progress live in `docs/superpowers/specs/`.

Testing: per-PR scoped QA and the nightly full suite are described in [docs/testing.md](testing.md).

All UI work must follow the [UI design rules](ui-rules.md).

## Later

- **Hosted Tabs server**: run Tabs on online hosting so bots, routines and tasks keep running when your own computer is asleep or offline. Later goal. What exists today: a server on another computer of your own (`tabs serve`, Tailscale; see [linking computers](guide/linked-computers.md)) and [sync and backup](cloud-sync.md) through your own Cloudflare account, which stores data but runs nothing.
  - Considerations: the hosted server would take the hub role (and needs a clean way to move it between the Mac and the host); secrets and the vault key (`secrets.key`) would have to live on or be unsealed by the host; bot computers (Docker display, Chromium, VNC) would run on the host.
  - It conflicts with the iOS spec's no-cloud rule for the phone (no relay or account), which would need revisiting.
- **Self-hosted ntfy for phone push**: the Mac runs ntfy (`brew install ntfy`) listening on its tailnet address with `upstream-base-url: https://ntfy.sh`. Only a tiny wake-up poll request (a topic hash) goes through ntfy.sh so Apple push can deliver background alerts on iPhone; the message content stays on the Mac and the ntfy app fetches it over Tailscale. The phone's ntfy app subscribes to the Mac's address. Effort: under an hour.
  - Tabs changes: point the notify server setting at the Mac's ntfy, and fix the hardcoded `ntfy://ntfy.sh` link in `packages/server/src/plugins/devices/index.ts`.
  - Unknown: whether the ntfy iOS app accepts a plain-HTTP server, since HTTPS certificates are off on Kyle's tailnet. If not, the fix is asking Kyle to enable tailnet HTTPS certificates.
  - Separately, later: Tabs' own in-app push via APNs, which needs a paid Apple developer account (M to L).
- **Recursive self-improvement**: a loop where the agent reviews its own performance, spots weaknesses, writes fixes or new skills, tests them against recorded runs, and merges the ones that pass into its own prompt or codebase.
  - Guardrails: it cannot rewrite its safety rules or delete its own memory, and every self-change is logged and reversible.
  - Hard problem: telling real improvement apart from overfitting to recent tasks.
