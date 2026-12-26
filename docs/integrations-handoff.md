# Integration handoff · 2026-12-21

Build `d89288373` includes the registry, tool risk checks, catalog, connection flow and OAuth lifecycle work through INT-4. This branch incorporates `origin/feat/int-5a-ui`. Look under Settings → Integrations. The Google plugin supplies its own entry so Gmail uses the existing account and permission controls.

| Service | Current path | Remaining live check |
| --- | --- | --- |
| [Notion](https://developers.notion.com/docs/mcp) | Open Connect, review the requested access and choose Sign in. | Authorize a test workspace, read one shared page, disconnect and confirm access ends. |
| [Slack](https://docs.slack.dev/ai/mcp-server/) | Open Setup and use the provided manifest for an internal app. Sign in stays disabled until the app credentials are configured. | Have the workspace owner approve the app, then test a permitted search and revoke access. |
| [Gmail](https://developers.google.com/workspace/gmail/api/auth/scopes) | Open Gmail to reach Google Workspace. Use the existing Google account flow and grant only the needed access. | Check account selection and read a test thread. Keep send approval separate. |
| [Apple container](apple-container-eval.md) | Homebrew installed Apple container 1.8.0 on the development Mac. Tabs detected it as running and a disposable Alpine container ran and exited successfully. | Check the full Bot image, screen control and teardown on the intended host. |

The isolated desktop tests open the Notion and Slack dialogs and navigate to Google Workspace. Server fixtures cover setup, Google mail, account selection and the integration lifecycle. No workspace was authorized. The runtime smoke test was separate from the isolated tests and left no running containers.

## Which computer runs the container?

Settings → Computer → Bot computers run in selects the sandbox on the Tabs server host. The computer plugin resolves the sandbox per Bot in `sandbox.ts` and launches the runtime locally through `backend.ts`. A paired daemon provides host operations. Pairing it does not register its container runtime as a sandbox provider. A separate Tabs server on a supported Mac can use its own Apple installation for its own Bots.

### Use the other Mac as the Tabs backend

1. On the host Mac, open Settings → Serving. Enable **Let other computers use this server** over Tailscale, choose **Add a computer** and use the one-time Tabs app link.
2. On the client, open the link or paste it in Settings → Serving → **Pair another computer**. Select **Switch** for that server. Switching relaunches Tabs into the host's workspace. It does not move local chats.
3. To prevent local fallback on the client, enable **Use only the paired server**. The client retries while the host is down. Keep the host awake and its Tabs server available.
4. Select **Apple containers** in the host workspace once the runtime is available on that Mac. Its Codex account and models also come from that host.

The app link avoids a standalone daemon installation. Desktop still launches its bundled machine helper for host operations. Remote-only mode controls server selection, not that helper.

The separate **Runs on** selector in the Bot computer plugin delegates a folder and processes to a linked server with host consent. That path uses the host process sandbox when available. It does not transport the Apple container desktop or screen. To use the other Mac's container backend, switch to its workspace as above.
