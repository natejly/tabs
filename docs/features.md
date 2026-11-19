# Features

A running list of Boathouse features: what is planned for later and why. Specs for features in progress live in `docs/superpowers/specs/`.

Testing: per-PR scoped QA and the nightly full suite are described in [docs/testing.md](testing.md).

All UI work must follow the [UI design rules](ui-rules.md).

## Later

- **Hosted Boathouse server**: deploy a Boathouse server to online hosting so bots, routines and tasks keep running asynchronously when the main Mac is asleep or offline. Later goal, not for now.
  - Considerations: the hosted server would take the hub role (and needs a clean way to move it between the Mac and the host); secrets and the vault key (`secrets.key`) would have to live on or be unsealed by the host; bot computers (Docker display, Chromium, VNC) would run on the host.
  - It conflicts with the iOS spec's no-cloud rule (no relay, cloud component or account), which would need revisiting.
- **Self-hosted ntfy for phone push**: the Mac runs ntfy (`brew install ntfy`) listening on its tailnet address with `upstream-base-url: https://ntfy.sh`. Only a tiny wake-up poll request (a topic hash) goes through ntfy.sh so Apple push can deliver background alerts on iPhone; the message content stays on the Mac and the ntfy app fetches it over Tailscale. The phone's ntfy app subscribes to the Mac's address. Effort: under an hour.
  - Boathouse changes: point the notify server setting at the Mac's ntfy, and fix the hardcoded `ntfy://ntfy.sh` link in `packages/server/src/plugins/devices/index.ts`.
  - Unknown: whether the ntfy iOS app accepts a plain-HTTP server, since HTTPS certificates are off on Kyle's tailnet. If not, the fix is asking Kyle to enable tailnet HTTPS certificates.
  - Separately, later: Boathouse's own in-app push via APNs, which needs a paid Apple developer account (M to L).
- **Recursive self-improvement**: a loop where the agent reviews its own performance, spots weaknesses, writes fixes or new skills, tests them against recorded runs, and merges the ones that pass into its own prompt or codebase.
  - Guardrails: it cannot rewrite its safety rules or delete its own memory, and every self-change is logged and reversible.
  - Hard problem: telling real improvement apart from overfitting to recent tasks.
