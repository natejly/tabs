# Desktop plugin contributions

Anything that is not the chat loop is a plugin. The server plugin lives in `packages/server/src/plugins/<id>`. The desktop side contributes through `createPluginHost()` (`packages/desktop/src/renderer/src/lib/pluginHost.ts`). One host in the renderer, one in the main process. Both follow the server plugin's enabled state (`settings.disabledPlugins`).

While a plugin is enabled, its contributions are registered. Disabling calls each hook's unregister and drops the contribution from the snapshot:

- **screens** — a panel slot (`shell`, `chat`) or a route (`voice` is the `#/voice` overlay window)
- **settings** — a section on a Settings page (`place`: `general`, `models`)
- **more** — a row in the More menu (the same list as Settings > Apps). Hidden server plugins, such as voice, add their row here
- **ipc / shortcuts / windows** — main-process hooks. Each returns a function that removes handlers, global shortcuts, or windows

Voice (`voiceDesktop`) is the first plugin on this host. Its floating widget is the `chat` panel. A later notch pill is a different panel. Enabling the notch does not remove or hide the voice widget.

```ts
import { createPluginHost } from './pluginHost'

const host = createPluginHost()
host.add({
  id: 'voice',
  screens: [{ id: 'widget', kind: 'panel', slot: 'chat' }],
  settings: [{ id: 'voice', title: 'Voice', place: 'general' }],
  more: { id: 'voice', label: 'Voice', to: 'settings:general' },
  shortcuts() {
    register()
    return () => unregister()
  },
})
host.setEnabled('voice', true) // registers
host.setEnabled('voice', false) // unregisters
```

The section below is an older packaging proposal. It is not the desktop contribution API.

# Plugins, skills and MCP servers (design, not built yet)

Status: proposal. Today the clone has a fixed built-in toolset and no MCP, plugins or skills.
Sources: `personal-agent/docs/reverse-engineering/` (boathouse findings, claude-desktop `findings/mcp.md`), and the always-on agents research
(`safety_and_approvals.md`, report §Blueprint).

## What the originals do

| | Boathouse | Claude Desktop |
|---|---|---|
| Where MCP runs | In the cloud box. The Mac daemon has no MCP executor. Config travels as `mcpConfigJson` on each prompt. | Three planes: the web page as MCP client, local agent servers, and remote servers in a separate `directMcpHost` process. |
| Local servers | none on the Mac | stdio in a utilityProcess (`disclaim:true`, env limited to HOME/PATH/…) |
| Packaging | marketplace "plugins" = skills + MCP; skills in the per-agent store | `.mcpb/.dxt` bundles; Zod manifest; zip-slip and size caps; PKCS#7 signature (optional unless policy requires it); org `can_install` allowlist |
| Tool control | per-server tool allowlist (`sand_tool_allowlist`), `mcpDisabledToolsByServerId`, `mcpCustomInstructions`, approval surface `mcp` (server + tool + destination) | per-tool toggles, `mcpCallsPerMinute` 30, `managedMcpServers.toolPolicy`, unattended MCP approval lifetime 0 days (fail closed) |
| Auth | connectors gateway OAuth; tokens server-side | OAuth 2.1 + PKCE S256, loopback redirect, tokens in safeStorage |
| UI | MCP Apps in `sand-mcp-app:` iframes with injected CSP | MCP-App widgets with a CDN-allowing CSP |

## Threats we design against
1. **Supply chain** (ClawHavoc: 341 of 2,857 skills malicious, typosquatting, "install this prerequisite").
2. **Tool poisoning:** a tool description or result carries instructions (Invariant Labs `~/.ssh` exfiltration; 5.5% of servers).
3. **Rug pull:** a server changes its tools or descriptions after you approved it.
4. **Lethal trifecta:** private data + untrusted content + an outbound channel in one turn.
5. **Stale grants:** cached data still used after OAuth access is revoked (AIID 1675).
6. **Cost and caching:** large tool schemas in every prompt and tools changing mid-turn break the cache.

## Design

**Units.** A *skill* is one `SKILL.md` (instructions + optional files, no executable install step). An *MCP
server* is a connection. A *plugin* is a manifest that bundles skills and MCP server definitions.

**Where things run**
- Remote MCP servers (streamable HTTP): the **server** is the MCP client (`@modelcontextprotocol/sdk`). OAuth
  tokens are encrypted in the server DB and never enter the box or the prompt.
- Local stdio MCP servers run **inside the Bot's box** (Docker), like Boathouse. Running a server on the Mac
  is off and not offered in v1. If it is added later: daemon-spawned, scrubbed env, deny-list paths, `ask`.
- We don't use Anthropic's hosted MCP connector (`mcp_servers` param). Anthropic would execute those calls
  itself, which skips our per-call approval gate and audit log.

**Install and pinning**
- Install only from a local file or URL the owner pastes. No marketplace, no auto-update, no install scripts.
  The UI shows the manifest, every skill's full text and every tool description before enabling.
- Each skill, plugin and server **toolset snapshot** (names + descriptions + schemas from `tools/list`) is
  stored with a SHA-256. If the hash changes on reconnect, the server is **disabled** and the UI shows a diff
  to re-approve (blocks rug pulls).
- Skills are text only. A skill that says "install X first" gets no special path: the Bot must use normal
  box_shell with normal approvals.

**Per-Bot enablement and tool policy**
- Servers and skills are enabled per Bot (Boathouse shares them across Bots; per-Bot scope limits blast radius).
- Each MCP tool has a policy: `always-allow | needs-approval | blocked`. The default is `needs-approval`;
  the owner may mark read-only tools `always-allow`. The server's own `readOnlyHint` is shown but **not trusted**.
- New approval surface `mcp`: the card shows server, tool and raw arguments. Auto-review stays
  reasoning-blind (H5) and is never fed tool descriptions or results.
- Limits: 30 calls/min per server, 60 s timeout, 100 KB result cap, budget caps apply (H1).

**Prompt and caching**
- MCP tools are sent with `defer_loading: true` plus the BM25 tool-search tool, so only the tools Claude
  looks up enter context. Built-in tools stay non-deferred.
- The tool set is fixed for a turn. Enable/disable changes apply at the next turn boundary, never mid-turn.
- Tool descriptions are capped at 1,024 chars and labelled as third-party. Every MCP result is wrapped
  `<untrusted_tool_output server="…" tool="…">`.
- Enabled skills appear as a short index (name + one-line description) in the persona block; the Bot reads
  the full `SKILL.md` on demand with a `skill_read {name}` tool.

**Lethal-trifecta guard (light taint tracking)**
- A turn becomes *tainted* once it has read untrusted content: a web fetch, an MCP result from a server marked
  `untrusted-content`, or a routine payload.
- In a tainted turn, any call to a tool the owner flagged as *outbound* (send email or message, post, write
  outside the box) is forced to `needs-approval`, whatever its policy or auto-review says.

**OAuth and revocation**
- The desktop main process runs OAuth 2.1 + PKCE with a loopback redirect on 127.0.0.1, then hands the tokens
  to the server.
- Disconnecting a server revokes the token and **purges** cached data from it: memories and documents tagged
  `source: mcp:<id>`, and stored tool results. The audit log keeps the record that they existed.

**MCP Apps (later)**
- Render in `<iframe sandbox="allow-scripts">` with `srcdoc`, a strict CSP (no network by default), and a
  narrow postMessage bridge (`ui/notify`, `tools/call` routed through the approval gate).

## Build order
1. Registry + remote HTTP MCP client + per-Bot enablement + `mcp` approval surface + pinning + audit.
2. Skills (local files, hash-pinned, `skill_read`, index in prompt).
3. Box-hosted stdio servers.
4. OAuth + revocation purge.
5. Tool search / `defer_loading`.
6. Plugins (manifest bundling 1–2).
7. MCP Apps.
