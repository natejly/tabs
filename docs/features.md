# Features

A running list of Boathouse features: what is planned for later and why. Specs for features in progress live in `docs/superpowers/specs/`.

All UI work must follow the [UI design rules](ui-rules.md).

## Later

- **Hosted Boathouse server**: deploy a Boathouse server to online hosting so bots, routines and tasks keep running asynchronously when the main Mac is asleep or offline. Later goal, not for now.
  - Considerations: the hosted server would take the hub role (and needs a clean way to move it between the Mac and the host); secrets and the vault key (`secrets.key`) would have to live on or be unsealed by the host; bot computers (Docker display, Chromium, VNC) would run on the host.
  - It conflicts with the iOS spec's no-cloud rule (no relay, cloud component or account), which would need revisiting.
