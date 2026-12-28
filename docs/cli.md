# The `tabs` command

`tabs` drives a Tabs server from a terminal. It needs Node 22 and talks to the server at `http://127.0.0.1:4000` (`--url` or `TABS_URL` for another port) with the command's own token in the data folder (`cli.json`; `--data-root` or `TABS_DATA_ROOT`). It is not the owner token: it cannot approve a card, make an allow rule, change a trust setting in Settings, or mint a pairing code that works (`tabs pair`, `tabs up` and `tabs serve --pair` print a code that stays inert until you approve it in the Tabs app). A Bot's shell can run `tabs`, which is why. The command may also not turn on Skip or Act for a Bot or a coding session, grant a Bot tools or autonomy, add a new project folder, or change the coding config: do those in the app. It also cannot open the server to your tailnet, answer or resume a workflow run, or read anything that is not on the short list `tabs` itself reads (a routine's webhook URL and deliveries, the phone's ntfy topic and Settings are refused); the server refuses everything not named, so a new route is closed to it until it is added on purpose. With the owner token (`TABS_TOKEN`) those work again. The approval dialog and the command print the same three-digit request number; approve only when they match, and a second request cannot replace one that is waiting. With no app on this computer (`tabs serve`), answer it from a terminal with the owner token: `TABS_TOKEN=<token in server.json> tabs pair approve <number>` (or `deny`). The token is sent only after the server answers a fresh challenge that only the holder of that token can, bound to the port you dialed so a relay on another port cannot pass it on (the data folder's id is public and proves nothing), and never to another computer (`TABS_TOKEN` is the way to reach one).

Where it comes from:

- **The app** installs `~/.local/bin/tabs` on first launch (Settings > About > tabs command: Install, Add to PATH, Remove). The launcher runs the bundle at `Tabs.app/Contents/Resources/tabs/tabs.mjs` on the Node on your PATH.
- **A checkout**: `bin/tabs install`.
- **curl** (unverified, nothing is published yet): `packaging/install.sh`, with `tabs-cli.mjs` and its `.sha256` from a release (`pnpm package` writes both to `packages/desktop/release/`, and the Release workflow attaches them).
- A Homebrew cask and a winget manifest are templates in `packaging/` (unverified; there is no Windows build).

macOS has its own `/usr/bin/tabs` (tab stops). `tabs install` puts `~/.local/bin` first in the PATH line it adds, and says so when another `tabs` still comes first.

## Commands

| | |
|---|---|
| `tabs .` / `tabs app [dir]` | Approve the folder, open an idle coding session in it, bring the app to it (starts the app on macOS). Uses the `boathouse://code/<bot>/<session>` link. |
| `tabs serve [--port] [--tailscale] [--pair]` | Run the server here, without the app. Refuses a second server on the same data folder. |
| `tabs up` | Start a background server if none runs, open it to your tailnet, print a pairing code. |
| `tabs status` | Server, who can reach it, whether your computers pair by themselves and which did, running work, daemon. |
| `tabs pair [--owner]` | One-time code and join link for another computer. Needs approval in the app; `tabs pair approve\|deny <number>` does it from a terminal (owner token). |
| `tabs pair auto [on\|off]` | Whether your other computers on this Tailscale account pair with this server by themselves (they can then run commands on it). It also lists the computers that did, by their Tailscale name. `tabs up` and `tabs serve --tailscale` say it when they open the server, and only then does it let them in. `on` and `off` need the owner token (`TABS_TOKEN`). A server that an older version or a script opened lets none in until you choose. |
| `tabs thread start <dir> [prompt\|-]` | `--worktree`, `--title`, `--engine`, `--model`, `--effort`, `--mode`, `--option k=v`, `--bot`, `--machine`, `--wait`. |
| `tabs thread send <id> <msg\|-> [--wait] [--fresh]` | `--fresh` starts a new agent conversation in the same session. A waiting question is answered instead of queuing a turn. Exit 0 ok, 1 failed or stopped, 2 waiting for you. |
| `tabs thread show / list / configure / stop` | `show --json` also lists each sent message and who sent it. |
| `tabs thread settle / unsettle <id>` | Move a session to Settled, or back. |
| `tabs mcp url` | The MCP address for an agent in your own terminal. |
| `tabs project list / add / rename / remove` | |
| `tabs usage limits / tokens / cost [--since --until]` | One JSON object; reads the ledger, never asks a provider. |
| `tabs doctor [--fix]` | Local and server checks. `--fix` compacts the database (refuses while sessions run unless `--force`). The same action is Settings > About > Database space > Reclaim. |
| `tabs trace summary [--since 24h] [--limit n]` | Tool latency (p50, p95), failures and turn endings from `logs/loop.jsonl`. |
| `tabs theme set / clear / show` | Publishes CSS custom properties as the environment theme (`environment-theme.json`, owner only). Clients applying it is the themes package. |
| `tabs feedback send / list` | Notes kept in `feedback.jsonl`. Nothing is sent anywhere. |
| `tabs browser open <url> [--bot \| --thread]` | Opens the page in a Bot's browser. |
| `tabs triage [--engine claude\|codex] [--print]` | Starts Claude Code or Codex with a playbook that uses the commands above. |

`tabs workflow ...` lists, shows and signals workflow runs (`tabs workflow --help`); starting one is the app's alone (Settings > Labs > Workflows > Definitions > Run). Not here: a login service for the server itself (the run-survival service is its own package).

Server side: the `tabscli` plugin (`/api/tabscli/*`, owner only) adds what the existing routes lack: host info, database space and reclaim, trace summary, daily usage, the environment theme and feedback notes.
