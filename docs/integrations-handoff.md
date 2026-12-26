# Integration handoff · 2026-12-21

Build `d89288373` includes the registry, tool risk checks, catalog, connection flow and OAuth lifecycle work through INT-4. This branch incorporates `origin/feat/int-5a-ui`. Look under Settings → Integrations. The Google plugin supplies its own entry so Gmail uses the existing account and permission controls.

| Service | Current path | Remaining live check |
| --- | --- | --- |
| [Notion](https://developers.notion.com/docs/mcp) | Open Connect, review the requested access and choose Sign in. | Authorize a test workspace, read one shared page, disconnect and confirm access ends. |
| [Slack](https://docs.slack.dev/ai/mcp-server/) | Open Setup and use the provided manifest for an internal app. Sign in stays disabled until the app credentials are configured. | Have the workspace owner approve the app, then test a permitted search and revoke access. |
| [Gmail](https://developers.google.com/workspace/gmail/api/auth/scopes) | Open Gmail to reach Google Workspace. Use the existing Google account flow and grant only the needed access. | Check account selection and read a test thread. Keep send approval separate. |
| [Apple container](apple-container-eval.md) | Homebrew installed Apple container 1.8.0 on the development Mac. Tabs detected it as running and a disposable Alpine container ran and exited successfully. | Done on the development Mac on 2026-12-21: full Bot image, screen control and teardown (below). Still open: the same run on a second Mac used as the Tabs backend, and the screen seen in the desktop app's own viewer. |

The isolated desktop tests open the Notion and Slack dialogs and navigate to Google Workspace. Server fixtures cover setup, Google mail, account selection and the integration lifecycle. No workspace was authorized. The runtime smoke test was separate from the isolated tests and left no running containers.

## Apple container live check · 2026-12-21

Host: the development Mac, macOS 26.6.2 (25G83), arm64, Homebrew `container` 1.8.0, service already running. No Docker and no Rosetta on this Mac.

```bash
container system status                      # running
# image: built by the app's own builder (plugins/computer/image.ts), which runs
container build -t boathouse-box-display:4 packages/server/docker/box-display
# the Bot computer, through the sandbox slot and the HTTP routes
cd packages/server
BOATHOUSE_APPLE_CONTAINER_TESTS=1 BOATHOUSE_LIVE_SHOTS=/tmp/shots \
  tsx --test src/plugins/computer/apple-container.live.test.ts
container list --all; container volume list; container network list
```

The test (`apple-container.live.test.ts`, skipped unless `BOATHOUSE_APPLE_CONTAINER_TESTS=1`) creates a Bot, picks Apple containers with `PUT /api/capabilities/sandbox`, and uses the same slot provider and routes as the app. It passed twice, about 19 s each.

| Step | Result |
| --- | --- |
| Image | Built in 98 s after the Rosetta fix below. `boathouse-box-display:4`, arm64. |
| Start | `POST /display/wake` made the container and both volumes, provisioned the `box` and `chrome` users and brought the screen up in about 1.4 s. No published ports. The Bot's shell runs as `box`. |
| Live view | `container exec socat` to `127.0.0.1:5900` returned the `RFB 003.008` greeting. Chromium 156 answered `Browser.getVersion` on its DevTools socket. |
| Screenshot | `GET /display/screenshot` returned a JPEG. A full 1280x800 frame is in [design/apple-container-live-check.jpg](design/apple-container-live-check.jpg). |
| Input | `POST /display/input` is refused (409) before `POST /display/control`. After it, a click moved the pointer to the asked point, and typed text plus Return ran in an xterm on the screen and wrote a file. |
| Stop, wake | `POST /box/stop` left it stopped. A second wake brought the screen back with the home volume's file intact. |
| Teardown | `POST /box/reset` removed the container and both volumes. Afterwards `container list --all` showed no Bot computer, `container volume list` was empty and `container network list` showed only `default`. |

Found and fixed on the way:

- **Rosetta.** `container build` failed in 7 s with `Rosetta is not installed`: Apple's builder VM asks for Rosetta by default. On this Mac `~/.config/container/config.toml` now has `[build] rosetta = false`, followed by `container system stop` and `container system start`. The app does not change that file. Its image build error now names both ways out (install Rosetta, or that setting) in place of the raw error.
- **Builder left running.** The build leaves Apple's `buildkit` builder VM (2 GB) running. The app now runs `container builder stop` after a build. The stopped builder still shows in `container list --all` and keeps the build cache. `container builder delete` removes it.
- **Build progress.** Apple's step lines (`[linux/arm64 13/14]`) were not counted. They are now.

Not checked: the screen in the desktop app's viewer (the WebSocket proxy and noVNC), a Bot's own `computer` tool driving the screen in a real turn, the `~/files` bind mount, snapshot and restore, idle stop, memory use, and a second Mac as the Tabs backend.

## Which computer runs the container?

Settings → Computer → Bot computers run in selects the sandbox on the Tabs server host. The computer plugin resolves the sandbox per Bot in `sandbox.ts` and launches the runtime locally through `backend.ts`. A paired daemon provides host operations. Pairing it does not register its container runtime as a sandbox provider. A separate Tabs server on a supported Mac can use its own Apple installation for its own Bots.

### Use the other Mac as the Tabs backend

1. On the host Mac, open Settings → Serving. Enable **Let other computers use this server** over Tailscale, choose **Add a computer** and use the one-time Tabs app link.
2. On the client, open the link or paste it in Settings → Serving → **Pair another computer**. Select **Switch** for that server. Switching relaunches Tabs into the host's workspace. It does not move local chats.
3. To prevent local fallback on the client, enable **Use only the paired server**. The client retries while the host is down. Keep the host awake and its Tabs server available.
4. Select **Apple containers** in the host workspace once the runtime is available on that Mac. Its Codex account and models also come from that host.

The app link avoids a standalone daemon installation. Desktop still launches its bundled machine helper for host operations. Remote-only mode controls server selection, not that helper.

The separate **Runs on** selector in the Bot computer plugin delegates a folder and processes to a linked server with host consent. That path uses the host process sandbox when available. It does not transport the Apple container desktop or screen. To use the other Mac's container backend, switch to its workspace as above.
