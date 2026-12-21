# Integrations: what Tabs has today (audit of 2026-12-20)

**Question (owner, 2026-12-20):** "also can we add integrations to slack, notion, linear, etc?"

**Base:** CODE = P/wt.noindex/int-base-1220 = origin/build f1961cda9. Read only. Nothing was built, run or tested there. Static read only.
**Also read:** audit-1219/recovery/PACKAGES-R1.md (QF-E2, MA-4, QF-J) and audit-1219/DECISIONS.md. The QF-E2 worktree diff (wt.noindex/qf-qf-e2) was read for its MCP changes.

**Path shorthand** (all under CODE/packages):
- S = server/src
- SP = server/src/plugins
- D = desktop/src/renderer/src
- PR = protocol/src

**Evidence labels:** "read" means I read that code. "derived" means I applied the code's own regexes to sample tool names (script in the scratchpad, copies of the regexes). "UNVERIFIED" means it needs a real server or a live run, which this audit did not do. Tool names for Slack, Notion and Linear below are illustrative, not taken from the real servers.

---

## 0. Short answer

Most of the plumbing already exists. Tabs has a full MCP client, and Slack, Notion and Linear are all MCP servers. Adding them is mostly work on connection, classification and a catalog, not a new integration layer.

- **MCP client.** Streamable HTTP and local stdio, OAuth 2.1 with PKCE and dynamic registration, sealed tokens, a tool pin the owner reviews, a per-server on/off switch per Bot, taint and approval on every call. An owner can add Linear (bearer or OAuth) and Notion (local package plus token) today.
- **Linear** also has a separate first-party tracker inside the Issues plugin, using a pasted API key. It is read and write, but unverified against a real workspace.
- **Slack** has no first-party plugin, no catalog entry, and nothing in the code but a few send-detection regexes. The Slack hosted MCP server needs OAuth, and the MCP OAuth path is built. Nobody has run it against Slack, so that is UNVERIFIED.
- **The one-click experience is missing.** Today it takes about six steps in a dialog, with a URL typed or pasted. There is no "Connect Slack" tile that starts OAuth directly. The catalog entries for Slack, Notion and Linear are stale or point the owner at pasted tokens.
- **Approvals are blunt for third-party writes.** Every MCP tool is a write that asks by default, and every result is untrusted. But the tool's own risk metadata is thrown away. Zero uses of `readOnlyHint`, `destructiveHint`, `openWorldHint` or `idempotentHint` exist anywhere in `packages/`. Read-only tools ask like writes, and a destructive tool is only recognised if its name matches a word list.
- **Past decisions do not forbid this.** The 11-28 cut removed pasted model-provider keys and non-Claude/Codex engines. It did not touch MCP or tracker tokens. See section 3.

---

## 1. The MCP client

### 1.1 Transports

| Transport | Status | Where |
|---|---|---|
| Streamable HTTP | Built. This is the only remote transport. | SP/mcp/servers.ts:8 imports `StreamableHTTPClientTransport`; used at servers.ts:136 |
| stdio (a local command) | Built. Owner-only, sandboxed on macOS. | SP/mcp/stdio.ts; created through `stdioTransport` (stdio.ts); the add flow is SP/mcp/index.ts:67-70 and :150-171 |
| Legacy SSE | **Not supported.** There is no `SSEClientTransport` import anywhere in `packages/` (searched). A server that only speaks SSE fails to connect. | none |

**Defect already in the catalog.** SP/recommended/catalog.ts:33 offers Jira/Atlassian at `https://mcp.atlassian.com/v1/sse`, a path named for SSE. With no SSE transport this entry probably fails to connect. UNVERIFIED: needs a live check, and the vendor may serve streamable HTTP elsewhere. The coding-session side already knows the gap: SP/code-mcp/found.ts:15 marks `unsupported: 'sse'`.

**HTTP rules (read):**
- https is required, except localhost (servers.ts:78-85).
- No credentials in the URL (servers.ts:83).
- A server added by the owner is not blocked from private addresses. Only package-declared servers must resolve to public ones (`assertPublicHost`, servers.ts:109-114, applied at :282).
- Redirects are refused for package servers (`strict`, servers.ts:136).

**Other limits (read, servers.ts):**
- 500 tools per server, 100 pages (:38-39).
- 20 KB per input schema (:40).
- 1024-character descriptions (:41).
- 100 KB per result (:34).
- 30 calls a minute per server (:29, `allow` at :359).
- 60 s per call (:29).

**Stdio sandbox (read, SP/mcp/sandbox.ts:1-12):**
- A macOS seatbelt profile.
- Writes only in a per-server scratch folder.
- No home folder, keychain, browser profile or Tabs data root.
- The owner can tick "Run without sandbox".
- Local commands are added only from the home Mac (D/components/apps/AddMcpDialog.tsx:31, `canLocal`). The route is owner-only (index.ts:67-70, :105).

### 1.2 OAuth (SP/mcp/oauth.ts)

All read. UNVERIFIED against any real server unless stated: the tests use fakes (oauth.test.ts, 393 lines).

| Feature | Status | Where |
|---|---|---|
| PKCE | Yes. The SDK's `startAuthorization` makes the verifier and challenge. | oauth.ts:212 |
| `state`, single use, 10 minute expiry, capped at 20 pending | Yes | oauth.ts:139-148, :221-226 |
| RFC 9207 `iss` check | Yes. A missing `iss` is refused when the server advertises it. | oauth.ts:129-135, :226 |
| Protected resource metadata (RFC 9728) | Yes. It reads the `WWW-Authenticate` hint from a 401, else the well-known path, and refuses a different resource. Only the first listed authorization server is used. | oauth.ts:103-126 (comment at :120) |
| Authorization server metadata (RFC 8414 and OIDC) | Yes. The issuer must match, and every endpoint must be https. | oauth.ts:121-124 |
| Resource indicators (RFC 8707) | Yes. `resource` goes on the authorize, token and refresh requests. | oauth.ts:212, :229, :301 |
| Dynamic client registration (RFC 7591) | Yes, as a public native client with a loopback redirect. | oauth.ts:202-206 |
| Client ID metadata documents (CIMD) | Built, **off by default and UNVERIFIED**. The owner must host a JSON file at an https URL and put that URL in a setting. Tabs has no public host, so no real server has fetched one. | oauth.ts:162-178 and :201; setting at SP/mcp/index.ts:48-50 |
| Pre-registered client ID and secret | Yes, typed by the owner. The secret may be a secret-provider reference. | oauth.ts:200 and :183-188 |
| Registration order | Typed client ID, then CIMD, then dynamic registration. If none applies: "needs a client ID registered for Tabs". | oauth.ts:199-207 |
| Token refresh | Yes. One refresh at a time per server. A rotated refresh token replaces the old one in one write. A refused refresh marks `needs: 'signin'`. | oauth.ts:268-314 |
| Step-up (`insufficient_scope`) | Yes, up to 3 times, then Tabs stops. | oauth.ts:318-335, :342-344 |
| Revoke (RFC 7009) | Yes, best effort. It runs on sign-out and on remove. | oauth.ts:347-366; servers.ts:537 |
| SSRF guard on discovery, registration and token requests | Yes. Every hop is resolved and refused if private. The checked address is the one connected to. Redirects are followed for GET only. | oauth.ts:74-96 |
| Redirect | Loopback `http://127.0.0.1:<port>/callback` only. | oauth.ts:150-155; desktop main loopback.ts:8-40 and ipc.ts:261-272 |

**Sign-in only works from the desktop app on the home Mac.** The loopback listener lives in the Electron main process (`desktop:oauthListen`). On the web or iOS the dialog tells the owner to sign in from Tabs on the Mac (AddMcpDialog, the `canLocal` Banner at about line 108). A phone cannot start a Slack or Notion sign-in.

**MCP OAuth is not what the Tabs catalog says it is.** The header comment at SP/recommended/catalog.ts:10 says "the add dialog supports a bearer token only (no MCP OAuth)". That is stale. OAuth is built (the `signin` step at index.ts:110-117). The stale comment is why Slack was left out of the catalog and Notion was offered as a pasted-token local package.

### 1.3 Where tokens and secrets live

| Secret | Where | Sealing | Where read |
|---|---|---|---|
| Bearer token | `mcp_servers` store, field `token` | AES-GCM with the data-root key (`seal`, S/secrets.ts) | servers.ts:244 (`tokenOf`), :551 (`sealToken`) |
| OAuth access and refresh token, client secret | `mcp_servers.oauth.sealed`, one JSON blob | same | oauth.ts:236, :257 |
| Stdio env values | `stdio.env`, each value sealed | same | SP/mcp/stdio.ts:65-70 |
| Secret-provider reference (1Password) in a token or client secret field | Stored as a reference. It is read when used. | the provider | oauth.ts:183-188; servers.ts:244 |
| Redaction | Every token seen is added to the log redactor. | | `rememberSecret`, oauth.ts:231-232, :275 |

- A token never leaves the server: the details route returns only a shortened URL and the tool diff (index.ts:54-58).
- URLs are shown without query or fragment (`shown`, servers.ts:548).
- Removing a secret provider drops the tokens that read from it (servers.ts:557-565).

**Owner-only routes (read).** All of these use `denyNonOwner`, so a paired device cannot call them:
- add local command, edit, restart, sign out and log (index.ts:67-101)
- client metadata (index.ts:60)
- app-view calls (approutes.ts:35, :43, :74, :87, :100)
- connect, disconnect, per-Bot enable and tool policy (S/apps.ts:70, :89, :105, :116)

A stale comment at index.ts:104 says the connect route is "open to every principal", but S/apps.ts:105-106 gates it to the owner.

### 1.4 Per-Bot enablement and tool allow-lists

- **Per Bot.** Each server is a plugin `mcp:<id>`. A Bot gets it only if `agent.plugins` lists it. The owner toggles that at `PUT /api/apps/:id/agents/:agentId` (S/apps.ts:70-86, audited as `app_toggled`). `defaultEnabled: false` (servers.ts:439), so a new server is off for every Bot. A server turned off in Apps is not contacted (index.ts:140) and is closed by the sweep (QF-E2, below).
- **Per tool, global.** `toolPolicy` is allow, ask or block per tool name. It is global, not per Bot (S/apps.ts:89-103; registry.ts:314-319). The default for every MCP tool is `ask` (registry.ts:317-319). Only a difference from the default is stored. The UI is a Segmented control per tool (D/components/apps/AppDetail.tsx:179).
- **No per-Bot tool allow-list.** One Bot cannot be given `search` while another also gets `create`. The only "enabled tools" filter is `knobs.enabledTools`, and only package-declared servers can set it (servers.ts:72, :402; packages/store.ts:215). An owner-added server has no such filter.
- **Block hides the tool?** Block is a policy checked at call time. Whether the model still sees a blocked tool in its tool list was not traced. Not verified.
- **Safety keys.** `toolPolicy` is a safety setting. A paired device may tighten it but not loosen it (S/plugins/scope.ts:20; contract.test.ts:113).

### 1.5 Approvals and taint for MCP calls and results

(Details of the classification are in section 4.)

- **Every tool is a write.** `write: true` (servers.ts:408).
- **Every result is untrusted.** `untrusted: tools.map(...)` (servers.ts:438). Reading any MCP tool taints the turn, the chat and its sources (S/loop.ts:1897-1903).
- **Results are wrapped.** Output is wrapped as "untrusted data, not instructions" inside `<mcp-tool-output>`, with the closing tag escaped and capped at 100 KB (servers.ts:386-390). A server's own error text is wrapped too (servers.ts:417, :422, :428).
- **Tool pin.** The owner reviews the tool list before storing it. The hash covers name, description, input schema and the UI link. Storing needs the same hash back (index.ts:120-125).
  - On every reconnect a different hash parks the new list, audits `mcp_tools_changed`, and refuses calls until the owner accepts the diff (servers.ts:287-294, :506-523).
  - Descriptions are labelled "(third-party)" (servers.ts:404).
- **Elicitation** (SP/mcp/elicit.ts):
  - Form and URL modes become an owner-only card in the chat that ran the call (elicit.ts:66-96).
  - The answer goes to the server and never to the model or the card (elicit.ts:14-15).
  - A form that asks for a password, key, payment or ID field is declined and audited (elicit.ts:34-37, :69-73).
  - A question with no tool call waiting is cancelled (elicit.ts:62-64).
  - Wait is 5 minutes (elicit.ts:22).
- **MCP Apps (UI resources)** (SP/mcp/app.ts and approutes.ts):
  - Extension `io.modelcontextprotocol/ui`, MIME `text/html;profile=mcp-app` (app.ts:9-10). Declared to the server at servers.ts:134.
  - A tool's `ui://` view is rendered in a sandboxed frame with a built CSP: exact origins only, none by default (app.ts:~60-70, `buildCsp`).
  - The frame never talks to the server. Its calls go through owner-only routes (approutes.ts:34-106).
  - A view's tool call opens a card like a model call: `surface: 'writes'`, and `force: policy === 'ask'` (approutes.ts:55-64). A blocked tool or a halted app refuses it.
  - A view's `ui/message` is a `floor: 'send'`, `strict` card (approutes.ts:87-93).
  - A view may only call tools whose `visibility` includes `app` (approutes.ts:46).
- **Images in results are dropped.** An image part becomes the text `[image image/png]` (servers.ts:393-394). The model never sees an MCP image. This is the MA-4 finding. In PACKAGES-R1 MA-4 "tool lists and tool results follow capability" is not started (no ma-4 worktree exists), and no spec exists. See also design/model-agnostic.md, the "MCP image parts are flattened" line.
- **Rate limit** 30 per minute (servers.ts:359-366). Hooks (package `mcp_tool` hooks) run only on tools set to Allow (packages/hooks.ts:32).

### 1.6 The settings UI for adding a server

- **Entry.** Apps page, "Add MCP server" (D/pages/Apps.tsx:123 mounts `AddMcpDialog`). The dialog is D/components/apps/AddMcpDialog.tsx.
- **Fields.** Kind (web address or local command, local only on the Mac), name, URL, optional bearer token (a secret-source input that also takes a 1Password reference), and an OAuth client ID and secret block (AddMcpDialog.tsx about lines 103-125).
- **Flow.**
  1. Press Connect. Tabs asks the server. A 401 produces the `signin` step.
  2. The owner presses Sign in. The browser opens, the code comes back on the loopback, and the tokens are parked under a ticket.
  3. A review lists every tool with its description.
  4. The owner presses Add. Only the reviewed hash is stored (index.ts:103-130).
- **Import.** The dialog has a **paste** box for the `mcpServers` JSON that Claude Desktop, Cursor and `.mcp.json` share. It only fills the form (AddMcpDialog.tsx:111-112; D/lib/mcpJson.ts:1-35). It unwraps `mcpServers` or `servers`, and keeps command, args, env, and a url with a bearer token. It drops other headers and says so (AddMcpDialog.tsx:119).
  - There is **no file picker and no automatic read** of Claude Desktop's, Cursor's or VS Code's config files for the main MCP page.
  - There is an automatic read for **coding sessions only**: SP/code-mcp/found.ts:186-192 reads `~/.claude.json`, `~/.codex/config.toml`, `~/.cursor/mcp.json`, `~/.kiro/settings/mcp.json` and `~/.gemini/antigravity/mcp_config.json`, read-only. It offers them for adding to the code-mcp list, and secret values are left for the owner to retype (found.ts:25-26).
  - There is no read of Claude Desktop's `claude_desktop_config.json` or of VS Code's `mcp.json` anywhere.
- **A Recommended list** (Settings > Connections > Recommended) pre-fills the dialog (SP/recommended/index.ts; D AddMcpDialog `preset`). See section 2 for what it offers.
- **Coding sessions use a separate list.** SP/code-mcp/index.ts, with its own store `code_mcp_servers`:
  - per-project scope;
  - an approval signature, so any change to what runs needs a new approval (model.ts:38-40, :111);
  - a sharing switch that is off by default (model.ts:176);
  - an optional gateway (Labs, off by default) that keeps the sign-in inside Tabs and hands the agent only a per-session HMAC token (gateway.ts:12-20, :38).
  - OAuth is shared with the main client through `oauth.ts` (`CODE_MCP_PREFIX = 'cm-'`, oauth.ts:260-261).

### 1.7 In-flight work touching MCP (from PACKAGES-R1.md)

- **QF-E2 (plugins core, WIP snapshot d20337f89).**
  - It changes SP/mcp/index.ts: a new `sweepSessions` closes an open HTTP session when its app is turned off, so the session stops holding the bearer. It also closes sessions of a package that is off. Test: mcp/off.test.ts (new).
  - The rest of the diff is the scope guard (plugins/scope.ts), registry and a desktop registry fallback.
  - No spec yet. It has a wide blast radius. Any integration work on the plugin registry should land after it.
- **MA-4 (image parts).** Not started. It waits for MA-3. Design only.
- **QF-J (integrations fixes, branch fix/qa-qf-j).** Fixes items 02-11 and 13 of r2-integrations (Google, meetings, uploads, loopback). It does not touch MCP. Two findings matter for new OAuth code. r2-integrations item 09 says the Google loopback closes on the first `/callback` regardless of state (loopback.ts:14-27). The MCP flow shares that listener. Item 12 was refuted.
- **MCP findings already reverified** are in audit-1219/qa/r2-mcp-packages.reverified.md and r2-mcp-probe.reverified.md (1.5 KB each). I did not re-read them for this audit beyond their size; they are the place to look for open MCP defects.

---

## 2. Plugins

### 2.1 How a plugin contributes tools, cards, settings and routes

Read: SP/types.ts and docs/PLUGINS.md. Anything not core is a plugin (CODE/CLAUDE.md).

- **Manifest fields:**
  - `tools: ToolDef[]`, `hot`, `outbound`, `untrusted`
  - `cards` and `widgets`, which are interactive cards by type
  - `settings` (a field schema; stored under settings.plugins[id]; safety keys are rejected at boot)
  - `routes(app, ctx)`, always behind owner auth
  - `collections`, boot-time storage tables
  - `connection`, `connectVia`, `connectFirst`, `status`, `connect` and `disconnect`
  - `risk` (outbound, untrusted, destructive, floors, surface, `untrustedFrom`)
  - `capabilities`, `jobs`, `triggers`, `inbox`, `library`, `guide`
- **The generic connect contract:** `POST /api/apps/:id/connect` with a step body (S/apps.ts:105). `connectVia` says "oauth" or "open the app page" (types.ts:69; PR/index.ts:2942).
- **MCP servers become runtime plugins.** Each stored server is registered as `mcp:<id>` through `ctx.plugins.register(manifestFor(...))` (index.ts:134; servers.ts:399-471). It gets tools, an app-view widget, an elicitation widget and a context hook.
- **Risk can only tighten.** `risk.*` is unioned with the kernel's classification and can never remove a floor (types.ts:194-206). Only built-in plugin code can define `skipApproval` or `irreversible` (tools/types.ts:192-195 for `skipApproval`; `irreversible` is a ToolDef method at tools/types.ts:175). MCP tools define neither. This matters for section 4.
- **Packages (third-party plugins) can declare MCP servers** in a signed manifest or a Claude `.mcp.json`:
  - SP/plugins/packages/claudeplugin.ts:33-55 maps `.mcp.json` into the manifest (`auth: 'none' | 'bearer' | 'header'`).
  - They are signed and reviewed (packages/signing.ts, validate.ts), and installed from a GitHub-raw catalog the owner names (packages/catalog.ts:15-30).
  - Package servers get the strict transport and the public-host rule, and may restrict tools with `enabled_tools` (packages/store.ts:215).

### 2.2 First-party integrations that exist today

| Integration | What it is | Sign-in | Where |
|---|---|---|---|
| **Google Workspace** (Gmail, Calendar, Tasks, Drive, Docs, Sheets) | One plugin, many accounts, email and calendar cards, a send outbox that holds `gmail_send` for 90 s so the owner can cancel | OAuth 2 with a loopback redirect. The client is the owner's own (Settings or env), else a built-in desktop client with an obfuscated secret. | SP/google/index.ts; outbound list :39; untrusted list :40; connectVia :52; client.ts:96-106 (creds), :128 (loopback check); builtin-client.ts:28 |
| **Calendar** | Part of the Google plugin: `calendar_create`, `calendar_update` and `calendar_rsvp` are outbound. | same | google/index.ts:39; google/calendar.ts |
| **iMessage / Messages** | A plugin that reads and sends texts on the Mac, with approval | None, macOS permission | SP/imessage/ |
| **GitHub (through `gh`)** | The Pull requests page and its tools run a short, fixed list of `gh` commands, only on owner presses. The token is the owner's own `gh` login or a saved token. | The `gh` CLI's own login, or a sealed token in Settings > Source control and issues | SP/pulls/ghrun.ts:1-12; SP/sourcecontrol/tokens.ts:1-5 (sealed, owner secrets, off until the owner turns the block on) |
| **Issues** (GitHub, GitLab, Forgejo, Azure DevOps, GitCafe, TanStack, **Linear**, **Jira**) | Browse, filter, edit and comment. Bot tools `list_issues`, `read_issue`, `create_issue`, `comment_on_issue` and `set_issue_state`. | **Pasted API key** (Linear), or email plus API token (Jira), sealed and checked at add time. 1Password references work. | SP/issues/index.ts:7; linear.ts:1-2 (GraphQL, "Unverified against a real workspace"); service.ts:58-67 (`addAccount`); tools.ts:53 and :75-95 (write surface, `gateWhenTainted`) |
| **Source control tokens** | One token per provider and host. Bots never see a token. Routes return only the last 4 characters. | Pasted or a secret reference | SP/sourcecontrol/tokens.ts |
| **Logins (vault)** | Sign-in to sites without a Bot seeing the password | | SP/vault/ |
| **Recommended connections** (the "connectors" idea) | A data list that pre-fills existing flows. No registry of connectors and no per-vendor code. | | SP/recommended/catalog.ts, index.ts |

**There is no "connectors" abstraction.** What the owner called connectors is the Recommended list (a hard-coded array) plus the `connection` field on a manifest (`provider: 'google'` or `'mcp'`, google/index.ts:41; servers.ts:439). `registry.defaultPolicy` uses `connection` to default writes to Ask (registry.ts:317-319).

**Per DECISIONS.md (owner answer 3, 2026-12-19),** account-gated integrations including **Linear and Jira** are built against fakes, off by default, and labelled "unverified" in Settings and in the PR. That is why Linear is unverified in code.

### 2.3 What the Recommended catalog offers for the three named services

(SP/recommended/catalog.ts:26-37)

| Service | Entry | How it connects | Problem |
|---|---|---|---|
| **Linear** | `mcp-linear` (line 32), URL `https://mcp.linear.app/mcp` | "Paste a Linear API key as the bearer token" | The hosted server supports OAuth, which the client has. The entry asks for a key instead. Whether Linear's endpoint accepts a bearer key is UNVERIFIED. Also the Issues plugin has a separate Linear key path, so there are two Linear connections that do not know about each other. |
| **Notion** | `mcp-notion` (line 36), a local package `npx -y @notionhq/notion-mcp-server`, with a pasted `NOTION_TOKEN` | Local stdio plus a pasted integration token, run under the sandbox | Needs Node and `npx` on the Mac, a token the owner creates in Notion, and every page shared with that integration by hand. The hosted Notion MCP server (OAuth) is not offered. The comment at catalog.ts:10 says it is skipped because the client was bearer-only. That is no longer true. |
| **Slack** | **None.** | | Not in the catalog. The comment at catalog.ts:10 names Slack as an OAuth-only server that was "left out". The only Slack mentions in `packages/server/src` are send-detection patterns (feel.ts:260-261 `hooks.slack.com`, `chat.postMessage`; feel.ts:275 comment; botcomputer/policy.ts:28 `slackcat`). |
| GitHub | `mcp-github` (line 31) | "Paste a GitHub personal access token as the bearer token" | Works as a bearer. The GitHub Copilot MCP endpoint may also support OAuth. UNVERIFIED. |

The catalog is also a plain TS array, so a vendor change means a Tabs release.

### 2.4 Plugin sign-in methods, summarised

| Plugin | Method |
|---|---|
| Google | OAuth with a loopback redirect, an owner-owned or built-in client (Settings > Apps) |
| MCP (remote) | None, a pasted bearer token, an arbitrary header (package servers only), or MCP OAuth through the dialog |
| MCP (local) | Environment variables, sealed |
| Issues (Linear, Jira, ...) | A pasted API token or email plus token |
| Pull requests | The `gh` CLI's login, or a stored token |
| iMessage | macOS permission |
| Claude plan | The Claude CLI's own OAuth (Settings > Models). Not an integration. |
| ChatGPT plan | The ChatGPT sign-in. Not an integration. |

---

## 3. Limits from past decisions

**The 11-28 feature cut (PR #1263, merge 3a4897929) and DECISIONS.md.**

- **What #1263 did** ("Feature cut: Claude Code and Codex only, no pasted API keys, voice dropped from Bots"):
  - Removed pasted model-provider API keys and the "custom provider" feature. Evidence: PR/settings-registry.ts:467 ("Removed: pasted API keys were cut; chat runs on the Claude plan, ChatGPT sign-in or a local model"); e2e/pr/feat-feature-cut.spec.ts:5-19, which checks only Settings > Models and the engine list.
  - Cut engines other than Claude Code and Codex (later partly reversed by the 12-19 "Match T3 fully" answer, DECISIONS.md answer 2).
  - Dropped voice from Bots.
- **Does it limit integrations?** No, not directly:
  - The cut is about **model providers**. It does not mention MCP, trackers, Google, GitHub or Notion.
  - MCP bearer tokens, MCP env values, Linear and Jira tokens, source-control tokens and Google client secrets are all still pasted and sealed today. None of them is covered by the e2e or the registry text.
  - `secretPasteGuard` (settings-registry.ts:149; D/lib/secretPaste.ts) warns about a pasted key in the composer. It is chat hygiene, not an integration limit.
- **One indirect limit.** The cut's intent is "no pasted keys" as a product direction. A Slack or Notion integration that only works by asking the owner to create a token (bot token, internal integration) goes against that intent. That is a **design preference to confirm with the owner**, not a rule in code. OAuth sign-in matches the intent. This is the strongest reason to put MCP OAuth first.
- **DECISIONS.md items that bear on integrations:**
  - **Answer 3 (12-19):** account-gated integrations are built against fakes, off by default, and labelled "unverified". Linear and Jira are on that list. Slack and Notion are not named but would fall under the same rule, since there is no account here to test against.
  - **PARITY-BACKLOG item 5 (12-19):** coding sessions may use selected user MCP servers per session or project, behind an approval gate. Built as code-mcp.
  - **Section 3 override:** features that open shells, files or MCP servers to other devices or agents (shared terminals, agent-added MCP servers, the MCP gateway) ship **off by default** behind an explicit owner setting and the pairing and approval gates. The code-mcp gateway follows this (gateway.ts:20, `gatewayOn` defaults false; model.ts:176 `shareOn`).
  - **"Model agnostic" (12-20, item 3):** features are gated on what a model can do, not on provider. Relevant to MCP image results (MA-4).
  - **Safety stops (12-20 item 4):** "confirm before login, payment and send". Any third-party send must keep the send floor.
  - **Rule 6 of PLUGINS.md (line 167):** do not set `skipApproval`; mark send-like tools `outbound`.
  - **Testing:** live spend is limited to about $10 and only in throwaway repos (answer 4). Real Slack, Notion or Linear workspaces need an owner-created test workspace. Nothing here can be run against the owner's real ones without their say.
- **Not found:** a DECISIONS.md line that forbids or approves Slack, Notion or Linear specifically. No doc under docs/ names a Slack, Notion or Linear plan (grep over `*.md` and `*.ts` found only the mentions above).

---

## 4. Approvals

### 4.1 How a tool's write actions are classified today

The pieces, in the order the loop applies them (S/loop.ts:1925-2050, read):

1. **write.** An MCP tool has `write: true` (servers.ts:408) and the plugin's `connection.provider` is `mcp`, so its default policy is `ask` (registry.ts:317-319). `surfaceOf` gives the `writes` surface (toolpipeline.ts:40-41).
2. **outbound.** A tool is outbound if the plugin lists it in `outbound`. For MCP that list is every tool where `sendLike(t)` is true (servers.ts:438). `sendLike` is: the tool is a write **and** its name (underscores and dashes as spaces) plus its description matches `\b(send|post|reply|message|email|tweet|publish)\b` (servers.ts:169).
   - Words in the description count. A read-only tool whose description says "message" or "post" is also outbound. The match is whole words, so "messages" does not match.
   - An outbound tool uses the `outbound` surface and always asks the owner (loop.ts:2047; toolpipeline.ts:27-31). It is also a **Skip floor** (loop.ts:2012, `send: snap.outbound.has(u.name)`).
3. **untrusted (taint).** Every MCP tool is untrusted (servers.ts:438). Once a turn has read one, outbound calls are forced to ask whatever the mode (loop.ts:2047, "P5").
4. **name floors.** `skipFloor` (feel.ts:512) checks the full tool name `mcp_<server>_<tool>` against:
   - `SEND_NAME` (feel.ts:257): `send`, `mail`, `imessage`, `sms` or `reply` as a whole underscore-separated word. The `post` word is not in it.
   - `PAY_NAME` (feel.ts:265): purchase, checkout, stripe, venmo, paypal, zelle, pay, payment, charge, buy, invoice, transfer.
   - A `_sensitive` field in the input.
   - Vault tools.
5. **danger list.** `dangerHit` (feel.ts:295) adds: `send` (outbound or name), `payment`, `permanent-delete` (only if the ToolDef defines `irreversible`, which an MCP tool cannot), `account-security` (a fixed name list: device pair/revoke, password and 2FA changes, token or key revoke or rotate).
6. **Auto mode.** MCP tools are always vetted by the classifier on an attended turn (approvals.ts:66). Names with `send`, `pay`, `delete`, `charge`, `transfer`, `spend` go to the owner without a classifier (`alwaysHuman`, approvals.ts:95-99).

**The six categories in the brief:**

| Category | Kernel classification today | Applies to a third-party MCP tool? |
|---|---|---|
| send | Floor `send`, danger `send`, `outbound` surface | Yes, by word list on the name and description (`sendLike`) or the `SEND_NAME` token match |
| post | No separate class. `post` is in `sendLike` but not in `SEND_NAME`. | Yes through `sendLike` only. Slack `post_message` is outbound, but it gets no name-based floor, only the outbound-list floor. |
| delete | `alwaysHuman` in Auto mode (names with `delete`). `permanent-delete` danger only if the tool declares `irreversible`. | The Auto-mode rule applies. The danger rule **cannot** apply, since MCP tools cannot set `irreversible`. Deletion is just a write that asks. |
| payment | Floor `payment`, danger `payment`, by name tokens | Yes, by name. A tool called `create_invoice` is a payment; a tool called `send_money_to` is a send. |
| login | A vault floor for `vault_*` tools. Browser sign-in has its own rules in the Bot computer (BC-2). | No. A third-party tool that logs in or connects an account is not classified. |
| invite | **No classification.** The strings "invite" and "login" appear in feel.ts only inside forge-CLI parsing (line 198, a comment). | No. `invite_user` ends up as a plain write. |

### 4.2 Per-action approval, Skip, and owner control

- **Default.** Each call of an MCP tool raises a card (policy `ask`) with a `Server` field and the input as readable fields (SP/mcp/present.ts:5-8), and a detail block (servers.ts:411). "Always allow" on a card can grant the tool to that Bot for that chat when nothing forces the card (approvals.ts:384, :401).
- **Owner policy per tool:** allow, ask or block (S/apps.ts:89-103), global.
- **Skip permissions** is a per-Bot switch the owner sets (agents.ts:114). Under Skip every card is waived except the floors: send, payment, vault. Taint is waived. Force-push and override are waived (approvals.ts:413-417; feel.ts:509-512). The audit row records `approval_skipped`.
  - **Consequence for MCP:** under Skip, a Notion or Linear write, a delete, an invite or a Slack reaction runs without any card. Only a tool that matches the send or payment lists still asks.
- **Elicitation** is not an approval, but it keeps asking the owner (elicit.ts).
- **Unattended turns** (routines, heartbeats): a card nobody answers skips the step rather than raising it (approvals.ts:457).

### 4.3 How Slack "send message" and Linear "create issue" would be classified

**Derived** with the code's own regexes on illustrative tool names (UNVERIFIED names; the real servers may differ). Script: /private/tmp/claude-501/s/466517303421/scratchpad/classify.mjs.

| Tool (full name) | Outbound by `sendLike` | Skip floor | Payment | Auto: always the owner | Result under default Ask | Result under Skip |
|---|---|---|---|---|---|---|
| `mcp_slack_slack_send_message` | yes | yes (send) | no | yes | Card, `outbound` surface | **Card (floor)** |
| `mcp_slack_slack_post_message` | yes | yes (via the outbound list, not the name) | no | no | Card | **Card (floor)** |
| `mcp_slack_slack_add_reaction` | no | no | no | no | Card (write) | **Runs unasked** |
| `mcp_slack_slack_search_channels`, `slack_read_channel` (reads) | no | no | no | no | **Card (write)** | **Runs unasked** |
| `mcp_slack_slack_invite_user` | no | no | no | no | Card (write) | **Runs unasked** |
| `mcp_linear_create_issue` | no | no | no | no | Card (write) | **Runs unasked** |
| `mcp_linear_create_comment` | no | no | no | no | Card (write) | **Runs unasked** |
| `mcp_linear_delete_comment` | no | no | no | yes | Card (write) | **Runs unasked** |
| `mcp_linear_list_issues` (read) | no | no | no | no | **Card (write)** | **Runs unasked** |
| `mcp_notion_notion-create-pages`, `notion-update-page` | no | no | no | no | Card (write) | **Runs unasked** |
| `mcp_notion_notion-create-comment` | no | no | no | no | Card (write) | **Runs unasked** |
| `mcp_notion_delete_page` | no | no | no | yes | Card (write) | **Runs unasked** |
| `mcp_notion_API-post-page` (creates a page) | yes (false positive: "post") | yes | no | no | Card, outbound | **Card (floor)** |
| `mcp_billing_create_invoice` | no | yes (payment) | **yes** | no | Card | **Card (floor)** |

What this says:
- **Slack "send message" is already safe.** It is outbound, a Skip floor, and Auto never decides it. This is the case the existing regexes were written for.
- **Linear "create issue" is a plain write.** It asks by default and runs without any card under Skip. The Issues plugin's own `create_issue` tool is handled the same way, with `gateWhenTainted` (issues/tools.ts:75), which asks once the turn is tainted.
- **Reads are treated as writes.** `list_issues` and `read_channel` raise a card by default, because Tabs cannot tell a read from a write. The only way to stop that is for the owner to set each tool to Allow, one by one, per tool name (S/apps.ts:89). With Allow set on a read, the call runs unasked but still taints the turn.
- **Deletes and invites are unmarked.** Neither is a floor or a danger-list hit.
- **Slack "send" with the name `post_message` or a reaction or invite** depends on spelling and description text. That is fragile.

### 4.4 MCP tool annotations

- **Searched:** `readOnlyHint`, `destructiveHint`, `openWorldHint`, `idempotentHint` across all of `packages/` (ts and tsx, excluding node_modules). **Zero hits.**
- `listTools` copies only `name`, `description`, `inputSchema` and `_meta.ui` (servers.ts:184-204). The `annotations` object the SDK returns on every tool is discarded.
- The tool pin hash does not cover annotations (servers.ts:90-91). A server could therefore change a tool from `readOnlyHint: true` to false without the owner reviewing it, if Tabs started to use annotations without adding them to the hash.
- **What the annotations would give Tabs** if used (design input, not built):
  - `readOnlyHint: true` could mean "not a write". That would remove the card on reads under the right owner setting. It would still be untrusted, so the result still taints.
  - `destructiveHint` could feed a `ToolDef.irreversible`-like flag. That is a kernel concept only built-in plugins may set (tools/types.ts:175, :192-195), so it would need a generic hook, because MCP tools are not built-in code.
  - `openWorldHint` could feed outbound.
- **Trust.** The MCP spec says annotations are hints and untrusted unless the server is trusted. The owner has not "trusted" a server in any sense Tabs records beyond the tool pin. So annotations should only **tighten** (destructive or open-world makes it stricter), never loosen. For a loosening read-only hint, an owner opt-in per server is the safe design. This follows the `risk` rule that a plugin can only tighten (types.ts:194).

---

## 5. Gaps between today and a one-click "Connect Slack / Notion / Linear", largest first

Size is rough: S is days, M is a week or two, L is a longer package. All are design inputs for the next step, not designs.

| # | Gap | Why it matters | Size |
|---|---|---|---|
| 1 | **No first-class connector entry that starts OAuth in one click.** Today: open the dialog, type or paste a URL, press Connect, press Sign in, read a tool list, press Add (about six steps; AddMcpDialog.tsx). Slack, Notion and Linear need a tile (or a Recommended row) that carries the URL, the OAuth hint, the scopes and a known client, and starts sign-in directly, then lands on the tool review. The pieces exist: `startSignIn`, loopback, review, pin. | This is the one-click experience. | M |
| 2 | **No OAuth client identity for Tabs that real servers will accept.** Dynamic registration works only where a server offers it. Slack's hosted MCP server and some others require a pre-registered, vendor-approved client. CIMD is built but off and **unverified**, and needs a public https host Tabs does not have. A real "Connect Slack" needs Tabs to be a registered app with a client ID (and probably a vendor review). That is a business and hosting task, not code, and it cannot be done in this repo. Whether Slack's server accepts dynamic registration is UNVERIFIED (not checked; no network). | The hard blocker for Slack in particular. | L, mostly outside the code |
| 3 | **Third-party risk metadata is discarded** (section 4.4). Reads ask like writes; deletes, invites and generic writes are not floors; the owner must set Allow tool by tool. Needs annotations kept, hashed into the pin, and used to tighten. And a generic hook so MCP tools can be marked destructive or irreversible (today only built-in code can). It touches the approval classification, which is a core file area with a wide blast radius. | Without it, a "Connect Linear" tile makes the agent ask on every read, and under Skip a Notion delete runs silently. | M |
| 4 | **Writes are classified by guessing words** (`sendLike`, `SEND_NAME`). Slack `post_message` and a Notion `API-post-page` are caught; an `invite_user`, an `add_reaction`, a Linear `create_comment` (visible to teammates) and a delete are not. Needs a typed per-vendor table (tool name to kind: send, post, delete, invite, payment, read) that the catalog entry carries, plus the annotation signal. Section 4.3 is the evidence. | A one-click tile can ship a known classification for the three named services. | S-M (a table), M with annotations |
| 5 | **No mobile or remote sign-in.** OAuth works only from the desktop app on the home Mac (loopback in Electron main). A phone or web client cannot connect Slack. Needs a relayed or device-code style flow, or an explicit "do it on the Mac" path with a pending request visible on iOS. | The owner uses iOS and remote access. | M |
| 6 | **Catalog is stale and hard-coded.** The OAuth-vs-bearer comment (catalog.ts:10) is wrong. Notion is a local `npx` package with a pasted token. Linear asks for a pasted key. Atlassian points at an SSE URL the client cannot speak. A data-driven, signed or remote catalog (the package catalog code in packages/catalog.ts could host one) would let entries change without a release. | Cheap and necessary for gap 1. | S |
| 7 | **No SSE transport.** Some vendors still serve only SSE (the Atlassian catalog entry shows it). The SDK has `SSEClientTransport`. Adding it means a transport choice on the record, the same auth fetch, and the same SSRF rules. | Needed for some targets, not for the three named ones if they serve streamable HTTP. UNVERIFIED which transport each serves. | S-M |
| 8 | **Two Linear connections** (Issues plugin key path and MCP). They do not share an account, a sign-in or a classification. Decide which is canonical, and whether the Issues UI should use the MCP connection. | Duplicate setup and different safety rules for the same service. | M |
| 9 | **Images in MCP results are dropped** (servers.ts:393-394). Notion and Slack return few images, but screenshots and file previews from other servers are lost, and a model with vision never sees them. This is the MA-4 package (not started, waits for MA-3). | Not a blocker for the three named services. | M |
| 10 | **No per-Bot tool allow-list.** One Bot cannot have read-only Slack while another can post. Policy is global per tool name. Needs a per-Bot override with tighten-only rules for paired devices. | Natural for a team workspace; not required for first release. | M |
| 11 | **Import is paste-only for the main MCP page.** Only coding sessions read other agents' config files (found.ts:186-192). No read of Claude Desktop's `claude_desktop_config.json` or VS Code's `mcp.json`. A "found on this Mac" list on the Add dialog, reusing found.ts and its secret handling, would cover it. | Convenience for owners who already set up servers elsewhere. | S |
| 12 | **Token expiry and revocation are not shown well.** `needs: 'signin'` is set and shown as "sign in again" (servers.ts:447), but there is no proactive check, notification or inbox row for an expired Slack or Notion token, and no scope display beyond the audit log. | Support load for long-lived connections. | S |
| 13 | **Webhooks and triggers from these services.** Google has a Gmail trigger job (google/gmail-trigger.ts). MCP has no event path. Slack mentions or Linear assignments cannot start a Bot turn. Out of scope for "connect", but the next ask. | Nice to have. | L |
| 14 | **Real-service verification.** Nothing here has been run against a real Slack, Notion or Linear. All OAuth tests use fakes (oauth.test.ts) and the DECISIONS.md rule labels the result unverified. A test workspace per service is needed before anything is called working. | Required before shipping. | S per service |

### What to keep, so integrations do not weaken safety

- The tool pin and review, wrapped untrusted output, sealed tokens, owner-only routes, the elicitation secret refusal, the sandbox for local commands, rate limits, and the send and payment Skip floors.
- Nothing in the existing code needs to loosen for these services. Slack "send message" already gets the strictest handling.

### Open questions for the owner (not decided here)

1. Should OAuth-only sign-in be the rule, and a pasted token a fallback? The cut's intent suggests so (section 3).
2. Is registering Tabs as an OAuth app with each vendor (Slack, Notion, Linear) something the owner will do, given gap 2?
3. Under Skip, should a delete, an invite and a comment by a third-party tool ask? The code says no today (section 4.3).

### Not verified in this audit

- Whether Slack, Notion's or Linear's hosted MCP servers use streamable HTTP, accept dynamic registration, or support CIMD. No network or vendor docs were read.
- The real names and descriptions of their tools (section 4.3 uses illustrative names).
- Whether a Blocked tool is still shown to the model.
- The contents of r2-mcp-packages.reverified.md and r2-mcp-probe.reverified.md.
- Line numbers cited as "about" are approximate (AddMcpDialog sign-in block, app.ts CSP, the `canLocal` banner).
