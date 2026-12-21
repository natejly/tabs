# Integrations: design (2026-12-20)

**Question (owner):** "also can we add integrations to slack, notion, linear, etc?" Main session direction: yes, one-click, on the MCP support Tabs already has.

**Base:** CODE = P/wt.noindex/int-base-1220 (origin/build f1961cda9), read only. Path shorthand under CODE/packages: S = server/src, SP = server/src/plugins, D = desktop/src/renderer/src, PR = protocol/src.
**Inputs:** design/integrations-1220/1-today.md (audit) and 2-research.md (research), DECISIONS.md, PACKAGES-R1.md, CODE/CLAUDE.md, docs/ui/REFERENCE.md. design/general-purpose.md did not exist when this was written: this design only assumes that Tabs starts as a general-purpose agent and that integrations (Notion, Slack, Linear are not coding tools) belong to general chats first. Re-check it when it lands.

**Evidence labels:** "read" = I read that code in CODE. "UNVERIFIED" = needs a real vendor server or a live run, which nobody here may do. Nothing in this document was built or run.

---

## 0. Summary

1. Build a **catalog plugin** (`SP/integrations/`) made of a data file plus a thin manifest. It turns a catalog entry into the existing MCP machinery: the same OAuth (`SP/mcp/oauth.ts`), tool pin, taint, approval gate and sealed tokens. No feature code goes in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts.
2. Two small **generic hooks** are needed in the plugin registry (`SP/registry.ts`), each its own commit (package INT-1). Nothing else touches a core file.
3. **Classification** (read, write, send, delete, invite, share, pay) is table first, annotations only tighten, and a missing annotation is a write. This needs no new kernel concept: MCP tools are built by plugin code, which can already set `destructive`, `irreversible`, `risk.floors` and the `outbound` list (section 3).
4. **First release** ships services a third-party client can connect to today without a partnership: Notion, Linear, Sentry and Airtable, plus the no-login Context7 and DeepWiki. All carry an "Unverified" label until the owner's manual QA line passes. **Slack is not one-click in release 1**: its hosted server only accepts Marketplace-listed or internal apps. That is owner decision D1.
5. **Availability is explicit.** A newly connected integration is off for every Bot until the owner chooses (corrects the audit; section 4). Coding tabs get integrations only through the existing MCP gateway, read-only by default (INT-7).

### Corrections to the audit (claims checked against CODE)

| Audit claim | What the code says | Effect |
|---|---|---|
| 1-today 1.4: "`defaultEnabled: false` (servers.ts:439), so a new server is off for every Bot." | **Not true for a live add.** `register()` (SP/registry.ts:135-140) calls `enableForAll(m)` the first time an `installable` plugin id is seen, and `installable` is any non-hidden plugin with a `connection` (registry.ts:66). `manifestFor` sets `connection: { provider: 'mcp' }` (servers.ts:439). So a freshly added MCP server is turned on for every Bot. The registry's own comment says so (registry.ts:152-153). `defaultEnabled: false` only affects `defaultIds()` and the badge. (read, not run) | For integrations this is wrong: it needs the first hook, `autoEnable: false` (INT-1). |
| 1-today 4.1 and gap 3: "MCP tools cannot set `irreversible`; a generic hook is needed so MCP tools can be marked destructive." | `manifestFor` builds the `ToolDef`s itself (servers.ts:401-425) and `ToolDef.destructive` / `irreversible` are plain optional methods (`irreversible` at S/tools/types.ts:175, `destructive` at :209). Only `skipApproval` is restricted to listed built-ins (plugins/types.ts, SKIP_APPROVAL_PLUGINS). The manifest also has `risk.floors` (plugins/types.ts, read in S/toolpipeline.ts:209) and `outbound`. | No core hook is needed for risk. The work is inside `SP/mcp/`. |
| 1-today 5 gap 3: reads are asked like writes. | True, and it is a registry rule: `defaultPolicy` returns Ask for every tool of a `provider: 'mcp'` plugin (registry.ts:317-319). | The second hook (INT-1): a tool declared `readOnly` defaults to Allow. `ToolDef.readOnly` already exists (S/tools/types.ts:127). |
| Skip waives destructive cards. | Under Skip only `send`, `payment`, `vault` and `taint` floors stay; `force-push` and `override` are waived (approvals.ts:410-417; `SkipFloor` is closed at feel.ts:511). A `destructive` flag alone does not stop a delete under Skip. | Delete, invite and share tools go in the plugin's `outbound` list so the send floor holds (section 3, owner decision D5). No new floor category (the manifest comment at plugins/types.ts says an 'account' floor is deliberately undecided). |
| Slack: "send message is already safe." | True for today's regex (`sendLike`, servers.ts:169), but it is a word match on name and description, so it also hits false positives such as a Notion `API-post-page`. | Replaced by the table (section 3); the regex stays as a tighten-only fallback. |

Also confirmed (read): tokens are sealed and owner-only (index.ts:87-130, apps.ts:105-122); every MCP result is untrusted (servers.ts:438); the tool pin hash omits annotations (servers.ts:90-91); `listTools` discards `annotations` (servers.ts:172-205, `out.push` at :203); the catalog comment at SP/recommended/catalog.ts:10 is stale and the Atlassian entry points at an SSE URL (catalog.ts:33) the client cannot speak; the redirect is loopback only (oauth.ts:150-155, desktop main/loopback.ts); a Connect card and a `connectPrompt` hook already exist (SP/core/connect.ts, SP/registry.ts:217-220, S/loop.ts:1984-1986, S/tools/suggest.ts:50).

---

## 1. The catalog

### 1.1 Where the list comes from

- **Default: a bundled, curated list, updated with releases.** One data file, `SP/integrations/catalog.json`, checked at boot by a zod schema (`SP/integrations/schema.ts`). A bad entry is dropped with a logged reason; the rest still load. It replaces the MCP entries in `SP/recommended/catalog.ts` that it duplicates (Linear, Notion's local package, Atlassian's SSE URL, Sentry's local package). The Recommended list keeps its non-MCP rows (Google, Messages, plans, Logins).
- **Optional, off by default (INT-9):** signed catalog updates reusing the package signing code (SP/packages/signing.ts, catalog.ts:15-30), and the official MCP Registry as a **discovery aid in Dev mode only**. The registry is still "preview" and documents itself as a feed for aggregators, not host apps (research section 5). Its entries never become one-click tiles. They only prefill the existing Add a custom server dialog, after the seven trust checks in research section 5 (vendor-domain namespace, https, no private hosts, show URL and scopes, ignore `packages`, pin after approval, treat text as untrusted).
- **The custom server path stays** exactly as today (AddMcpDialog, local commands, paste import). Its safety rules do not change.

### 1.2 Entry schema

```
id            slug, also the MCP server id: the runtime plugin is mcp:<id>
name, description (one sentence), category ('work' | 'dev' | 'data')
icon          an existing icon glyph name (fallback); the brand mark comes from `homepage` via AppIcon (D/components/apps/AppIcon.tsx:15-19)
homepage, docs (https links)
server        { url, transport: 'streamable-http', variants?: [{ id, label, url }] }   // e.g. Linear read-only /mcp/readonly
auth          { kind: 'oauth' | 'none',
                client: 'dcr' | 'cimd' | { public: clientId } | 'byo',   // registration, see 2.2
                scopes?: { read: string[], write: string[] },
                redirectPorts?: number[] }                                // only for a vendor that cannot take any loopback port
tools         { reads: string[], risky: { <toolName>: 'send'|'post'|'delete'|'invite'|'share'|'pay'|'write' }, trustReadOnlyHints: boolean }
account       { from: 'token' | 'tool', tool?: string }                   // 2.4
status        'verified' | 'unverified'                                   // shows an Unverified badge
needs?        'vendor-app'                                                // present = not listed as one-click, see 1.4
```

Rules the schema enforces: `server.url` is https (no credentials, no query), its host is not private (the same rule package servers get, `assertPublicHost` at servers.ts:109-114 and :282, applied to catalog servers); a `risky` tool name must be a plain tool name; `trustReadOnlyHints` defaults false.
The server URL is **pinned by the entry**: a catalog connection only ever talks to that host, and the OAuth issuer is recorded at sign-in (existing behaviour, oauth.ts:121-124).

### 1.3 First release (a third-party client can connect today, per the research)

| Service | Server | Registration | Evidence | Ships as |
|---|---|---|---|---|
| **Notion** | `https://mcp.notion.com/mcp`, streamable HTTP | CIMD or DCR, mandatory PKCE, `resource` and `iss` required | vendor page read | one-click, Unverified |
| **Linear** | `https://mcp.linear.app/mcp` (read-write), `.../mcp/readonly` (variant) | DCR, PKCE S256 | vendor page read | one-click, Unverified, "Access" select picks the variant |
| **Sentry** | `https://mcp.sentry.dev/mcp` | OAuth, "open", DCR or CIMD detail unconfirmed | search result only | one-click, Unverified, build step must confirm on the vendor page or drop the entry |
| **Airtable** | `https://mcp.airtable.com/mcp` | OAuth with DCR (aggregator description plus a vendor support page) | thin | one-click, Unverified, same rule |
| **Context7**, **DeepWiki** | existing URLs | none | already in catalog.ts:34-35 | unchanged, data only |

Second wave, data-only additions once the vendor page confirms an open client path (search-only evidence today): Supabase, Vercel, Todoist, Trello. No code is needed for them.

### 1.4 Everything else: status and fallback (owner decisions)

| Service | Status | Why | Fallback today |
|---|---|---|---|
| **Slack** | Not one-click. `needs: 'vendor-app'` | Hosted server `https://mcp.slack.com/mcp` refuses unlisted apps: Marketplace or internal apps only; confidential client, no DCR | A guided "bring your own Slack app" card (`client: 'byo'`): the owner makes an internal app, types its client ID and secret into the existing sealed OAuth fields (AddMcpDialog). Slack web API fallback is not built. **D1.** |
| **GitHub** | Existing bearer entry stays | Remote OAuth for a new third-party client unconfirmed | Pasted token. **D4** (pasted tokens vs the "no pasted keys" direction) |
| **Google Workspace** | Already first-party | Gmail, Calendar and Drive are the `google` plugin (SP/google/index.ts) | none needed. Google's own hosted MCP needs the owner's own Cloud client; not offered |
| **Asana** | Not listed | Needs a pre-registered MCP app, no DCR | `byo` later |
| **HubSpot** | Not listed | Needs a connector the user creates | `byo` later |
| **Microsoft 365** | Not listed | Preview, tenant admin consent, Entra app, licence | Graph API with an owner-registered app; separate project |
| **Atlassian (Jira, Confluence)** | Not listed, and the stale SSE entry is removed | Admin-maintained allowed-domains list, no published vendor path | Existing Issues plugin (Jira key, SP/issues) |
| **Figma** | Not listed | Catalog-only clients, 403 for others | Local Figma desktop server via custom server |
| Stripe, Cloudflare, Salesforce, Monday, ClickUp, Intercom, Zendesk, Canva, Dropbox, Box, Zoom, Discord | Not listed | Research marks them unconfirmed or risky (payments, DNS, customer replies) | Custom server path |

---

## 2. The connect flow

### 2.1 Overview

OAuth in the **system browser**, never an embedded page (RFC 8252). The Electron main process opens the authorization URL through `openExternalSafe` (D main/ipc.ts:261-272, main/window `openExternalSafe`, https or loopback only) and listens on `http://127.0.0.1:<random>/callback` (main/loopback.ts:8-40). The server side is the existing `startSignIn` / `finishSignIn` (oauth.ts:190-260): discovery by RFC 9728 and RFC 8414/OIDC, PKCE (S256), `state`, RFC 8707 `resource`, RFC 9207 `iss` check, SSRF-guarded fetches. The desktop's `signIn()` helper (D/components/apps/signIn.ts) already runs start, open, finish. The new part is the entry-driven wrapper:

1. Owner presses **Connect** on a card (or the in-chat Connect card opens that card with auto-start).
2. `POST /api/apps/mcp:<id>/connect` step `start`: the integrations plugin resolves the client (2.2), picks the scope set (2.3) and returns the authorize URL.
3. Browser sign-in, code returns on the loopback, step `finish` exchanges it and parks the tokens under a ticket (oauth.ts parkSignIn).
4. **Review** step lists every tool with its class (read, change, always asks) from the classifier, plus the scopes granted. This is the existing tool-pin review made richer.
5. Owner presses **Add**. Only the reviewed hash is stored (existing rule, index.ts:120-125). The server record gets `integration: { id, variant }`. Result: the owner chooses "Turn on for" (section 4).

Only the owner's click starts a sign-in. Agents and tests never sign in to a real account: all tests use the fake authorization server and fake MCP server (section 6).

### 2.2 Client registration (CIMD, DCR, static, own app)

Order, extending oauth.ts:199-207: (a) the owner's typed client ID (`byo`), (b) a **static public client** shipped in the entry (`client: { public: id }`, PKCE, no secret), (c) **CIMD** when the server advertises `client_id_metadata_document_supported` and the owner has set the metadata URL, (d) **DCR**. Today CIMD is built but off and unverified because Tabs has no public host (oauth.ts:162-178, :201; index.ts:48-50). **D2** decides the host. Until then Notion and Linear connect through DCR, which both support.
Costs to know: DCR registers a new client per sign-in because the loopback port is part of the redirect URI (a vendor developer page may show clutter; Airtable lists created clients). CIMD removes that (its document uses port-less loopback redirects, oauth.ts:174-178). A shipped client secret in a desktop app is not secret: the schema forbids shipping one. A vendor that needs a secret is `byo` or `needs: 'vendor-app'`.
A vendor that cannot accept any loopback port gets `redirectPorts`; this needs one generic argument on the desktop's `startLoopback(ms, ports?)` (main/loopback.ts:8), done in INT-4.

### 2.3 Scopes

Ask for the entry's `scopes.read` at connect. When a write tool is first used and the server answers `insufficient_scope`, the existing step-up runs (oauth.ts:318-335, at most 3 times, then stops; research section 6 on scope minimisation). The Integrations card shows what is granted. Servers that publish no scopes (Notion lists none) use the server's own challenge.

### 2.4 The account shown in the UI

Sources, first that answers: (1) fields in the token response (`team`, `workspace_name`, `authed_user`) and `id_token` claims when present; (2) one catalog-named read tool (`account.tool`) the plugin calls once after sign-in with fixed input; its text is escaped, capped at 80 characters, shown only to the owner, and never put in the model's context; (3) "Connected <date>". The account tool must be in the entry's `tools.reads` list, is called with no card, taints no chat (it runs outside any turn), and is audited (`integration_account_read`). A test proves it never raises a card in a chat. The existing `account?.label` row field (apps.ts:21-27) carries it. Real tool names and token-response fields are UNVERIFIED; QA line Q2.

### 2.5 Refresh, expiry, reconnect, disconnect

- **Refresh** exists: one refresh at a time per server, rotated refresh tokens replaced in one write, a refused refresh marks `needs: 'signin'` (oauth.ts:268-314). Notion's refresh tokens rotate on every use and Linear's connection has a 25-day refresh window (research); a daily plugin job (`jobs` hook, plugins/types.ts) refreshes idle integrations so an unused connection does not lapse silently. The job only refreshes tokens. It never calls a tool.
- **Expiry or revoked at the vendor:** status becomes `needs_connection` with the hint "<Name> needs you to sign in again" (existing, servers.ts:447-449); the card shows a **Sign in again** button (re-sign-in path, servers.ts:476-488). One notification through the notify plugin, once per lapse, never per call.
- **Disconnect** (one action, owner-only, confirm with `askConfirm`): RFC 7009 revoke (oauth.ts:347-366, best effort, INT-4 makes it return whether the vendor accepted), delete the sealed tokens and the client registration, delete the server record, keep the placeholder (so the card goes back to "Connect"), audit `integration_disconnected`. The card says "Revoked at <vendor>" only when the vendor answered; otherwise "Removed from Tabs. To finish, remove Tabs in <vendor> settings" with the docs link. Per-Bot toggles for that id are kept as unknown ids (idsFor keeps them, registry.ts idsFor comment) so reconnecting restores the same Bots.
- **Server down or offline:** a connect or `tools/list` failure that is a network error, timeout or 5xx is its own state, **Cannot reach <Name>**, with a Retry button and the error class. It is separate from `needs_connection` (sign-in), which is set only by a 401, a refused refresh or `needs: 'signin'`. The status row carries `reachable: boolean` (INT-4). No tokens are touched on an unreachable server.
- **A vendor changes its server URL:** this needs a release (the URL is pinned by the entry). Until then the owner uses "Add a custom server" with the new URL.
- **Sign-in from phone or web:** not possible (loopback lives in Electron). iOS shows status and a "Sign in on your Mac" request (INT-8). **D12.**

---

## 3. Safety classification (stops stay)

Every integration tool is labelled with one class. The class decides the card, the Skip behaviour and the toggle shown.

| Class | Examples | Default | Under Skip |
|---|---|---|---|
| **read** | search, get, list | Allow only when trusted (below); else Ask | runs |
| **write** | create or update an issue, page, comment (not visible outside the workspace's own data) | Ask | runs, as today (writes surface) |
| **send / post** | send a message, reply, publish, post a comment others are notified of | Ask, outbound surface, owner only | **card (send floor)** |
| **delete / invite / share / pay** | delete a page, invite a member, change sharing, charge | Ask or Block only (no Allow) | **card (send floor)** via the `outbound` list; a payment-named tool also keeps the kernel payment floor (feel.ts:265) |
| **unknown** (no annotation, not in the table) | any new tool | treated as **write** | runs |

**How a tool gets its class (INT-2, all inside SP/mcp/):**
1. The catalog entry's `tools.risky` table and `tools.reads` list decide first (exact names).
2. Otherwise annotations (`readOnlyHint`, `destructiveHint`, `openWorldHint`, kept by `listTools` and stored in a separate, separately hashed field, see "The annotations are pinned apart" below) can only **tighten**: `destructiveHint: true` is delete class; `readOnlyHint: false` or absent is write. `readOnlyHint: true` makes a tool a read **only** when the server is trusted for hints: the entry has `trustReadOnlyHints: true` (set by the build after manual QA against a test workspace) or the owner turned on "Trust this server's read-only labels" for it. The MCP spec says annotations are untrusted hints from untrusted servers.
3. Verbs tighten, even for a trusted read, but only the **leading verb** of the tool name (the first word after splitting on `_`, `-` or camelCase): `send|post|reply|publish|invite|share|delete|remove|archive|pay|charge|refund|transfer|grant|revoke`. `message` and `email` are nouns and are not verbs, so `get_message`, `read_email` and `search_message` stay reads. The table (step 1) comes first and is mandatory for every shipped entry, so the verb rule is only a net for tools nobody listed. The description scan (`sendLike`, servers.ts:169) stays for non-reads only, so a read whose description says "message" no longer asks.
4. A **missing annotation is a write**.

**How the gate sees it (no core change beyond INT-1):** `manifestFor` (servers.ts:399-471) sets per tool: `write` (not for reads), `readOnly: true` (reads; with INT-1 these default to Allow and are offered in plan mode), `destructive` and `irreversible` (delete class), membership in `outbound` (send, post, delete, invite, share, pay classes) and `risk.floors`. Taint stays: every tool is `untrusted` (servers.ts:438), results are wrapped as untrusted data (servers.ts:386-390), and once a read ran, outbound calls are forced to ask (loop.ts, P5).
**The annotations are pinned apart; the existing pin hash does not change.** `hashTools` (servers.ts:90-91) stays byte for byte as it is, so no stored server's hash changes and no existing server, routine or heartbeat is parked on upgrade (a parked server refuses calls until the owner clicks, servers.ts:287-294). Annotations go in a new `McpServer.labels` field with its own hash `labelsHash`, recorded at approval. Rules: a change that **tightens** (a label that makes a tool riskier or removes a read-only claim) applies at once and is logged (`mcp_labels_tightened`). A change that **loosens** (a flipped `readOnlyHint: true`, or a dropped `destructiveHint`) on a server that is trusted for hints parks only the labels for review, and until the owner accepts, the tool keeps its old (stricter) class; calls are not refused. A server with no stored `labels` (every server that exists today) takes its first labels as tightening-only: they are recorded, a read label has no effect unless the server is trusted, and trusting is an owner click. The safety goal holds because a read label matters only when the server is trusted for hints.
**Prompt injection and exfiltration:** reads taint the turn; the post-read send needs a card showing the exact text. The card detail (`detail` at servers.ts:411) shows the full message or page body, not a 80-character summary, for send, post and share classes (research section 6: show the content before it leaves). Link unfurl and auto-fetch warnings are a card note for posts that contain a URL.
**Owner control:** per tool Allow / Ask / Block (existing global policy route, apps.ts:89-103). A paired device may tighten, never loosen (scope.ts:20). Risky classes accept Ask or Block only, and the **server enforces it**: `PUT /api/apps/:id/tools/:tool` (S/apps.ts:89-103) returns 400 for Allow on a tool of a risky class (INT-2). A stored Allow on a tool that later becomes risky (a new table, a flipped label) is ignored at gate time and treated as Ask.

---

## 4. Where integrations are available

- **Per Bot, with a default for new Bots, in every kind of tab.** A connected integration is plugin `mcp:<id>`. A Bot has it only if `agent.plugins` lists it (existing allowlist, apps.ts:70-86). Hook 1 (`autoEnable: false`, INT-1) stops the registry's turn-on-for-everyone behaviour. The integration's setting "New Bots" (On or Off, default **Off**) feeds the manifest's `defaultEnabled`, which `defaultIds()` reads for new Bots (registry.ts:277-280). After Add, a step asks "Turn on for" with a select: this Bot / all Bots / none (default: the Bot whose chat showed the Connect card; from Settings, none). Same list in the Bot editor (BotEditor.tsx:150 already lists apps with a checkbox).
- **General chats and coding tabs alike, by different paths.**
  - Bot chats (general and coding-Bot threads): tools run in the Tabs server through `mcp:<id>` exactly as for any MCP server. Nothing else to build.
  - Coding sessions (Claude Code, Codex) run inside the agent's own process, so they use the separate coding list (SP/code-mcp). INT-7 offers a connected integration to coding sessions **only through the gateway** (SP/code-mcp/gateway.ts, off by default behind the Labs switch): the agent config holds a per-session HMAC token, never the vendor token (gateway.ts:12-20, :38). The gateway answers `tools/list` with the read set only and refuses risky tools by name, because the coding agent's own prompts, not Tabs cards, would otherwise be the only approval. An owner switch per integration, "Also allow changes in coding tabs", stays off by default. Pull-request surfaces stay coding-only under the general-purpose decision; integrations are not coding-only.
- **Can a Bot's computer use them? Indirectly, never directly.** MCP tool calls run in the Tabs server process (servers.ts `run`), not in the Bot's box. Tokens and the data root are never mounted into the box. The Bot calls the tool, gets the wrapped untrusted text back, and may pass the content on to its computer like any tool output. The box cannot call an integration itself. INT-6 adds a test that the integration token is not in the box's environment or mounts.
- **iOS:** status only (INT-8). The existing `ios: true` rows and `AppRow` already reach AppsView.swift; a new additive field `AppRow.integration` carries `{ unverified, needs, account }`.

---

## 5. The UI

All of it follows docs/ui/REFERENCE.md (read) and CODE/CLAUDE.md UI rules: only shared ui primitives and tokens, flat cards with a hairline border (glass is only on `.g-*` primitives and nothing new blurs; the blur budget of 3 holds), sentence case, 24 pt controls, `Tip` plus `aria-label` for icon-only buttons, `Dialog` or `askConfirm` (never `window.confirm`), `Field` plus `Select` or `Combobox` for any known option set, `t()` for every string, 600 weight only on titles. The settings registry (PR/settings-registry.ts) gets the new rows with ids; the UI ratchet test (`uiRatchet.test.ts`) must stay green.

### 5.1 Settings > Integrations

A new Settings page `integrations` (its own commit inside INT-5: `SETTINGS_PAGES` in D/lib/nav.ts:18, the nav group at nav.ts:12, `SettingsTarget` at PR/settings-registry.ts:12, and the tests that pin pages, updated on purpose). Content is a plugin settings block like the existing ones (D/plugins/*/settings.tsx).

- A card grid per category (Work, Developer, Data), reusing the `Card` pattern of D/pages/Apps.tsx:28-37: brand icon via `AppIcon`, name, one-line description, status pill (`badge`): Connected, Needs sign-in, Review changes, Not connected, and an **Unverified** badge while `status` says so. The Connect button is a sibling of the card button, never nested (Apps.tsx:37 comment).
- **Connect** is a primary small `Button`. `needs: 'vendor-app'` cards show "Set up with your own app" and a guided panel (Slack) instead of Connect.
- **Card detail** (opens in place, like AppDetail): 
  - header: icon, name, status, **Connected as** the account label, **Disconnect** (danger `askConfirm`);
  - **Access** `Select` when the entry has variants (Read only / Read and write);
  - **Available to**: a `Select` "New Bots: On / Off" and one `Switch` per Bot (pattern at AppDetail.tsx:158-161), plus "Coding tabs" with its own `Switch` and a hint that it needs the gateway;
  - **What it can do**: tools grouped Read, Changes, Always asks. Rows use the existing `Segmented` Allow / Ask / Block (AppDetail.tsx POLICIES); risky rows show Ask / Block and the text "Always asks you first";
  - **Trust read-only labels** `Switch` for entries that do not ship the trust flag, with a one-line warning;
  - **Review changes** `Banner` when the pin is pending, listing added, removed and changed tools;
  - the granted scopes and "last used" as hints; a "How to revoke at <vendor>" docs link.
- A last card, **Add a custom server**, opens the existing AddMcpDialog.
- Search keywords in the registry (slack, notion, linear, mcp, connect) so Settings search finds the page.

### 5.2 The per-Bot toggles

In the Bot editor's apps list, integrations appear under their own "Integrations" heading, name plus status, and a link "Manage in Settings". The same toggle appears in the Integrations card detail. Both call the existing `PUT /api/apps/:id/agents/:agentId` (owner-only, audited `app_toggled`).

### 5.3 The in-chat prompt

The mechanism exists: when a Bot meets an app that needs connecting, `showConnect` posts one Connect card per chat and plugin (SP/core/connect.ts `postConnectCard`, `offerConnect`; loop.ts:1984-1986; `suggest {kind:'integration'}` at tools/suggest.ts:50). It posts nothing on routine or heartbeat turns (`o.source !== 'user'` returns undefined). The gap is that an unconnected catalog entry is not a plugin yet. INT-3 registers one **placeholder manifest per catalog entry** under the same id `mcp:<id>` it will have when connected: no tools, status `needs_connection`, `suggestable: true`, `autoEnable: false`, and `connectVia: { kind: 'open', target: 'settings:integrations/<id>' }` so the card's button opens the Integrations card with auto-start (the `connect:` deep link pattern, D/context.tsx:412). When the owner connects, `register()` replaces the placeholder with the real manifest (same id). When they disconnect, the placeholder returns. The Bot therefore says "Notion is not connected" through the existing card, and the model text stays "do not paste links or setup steps" (core/connect.ts SHOWN). INT-6 must check that the not-connected list the model sees (the source of `suggest`) includes placeholders; if it filters on `hidden`, fix that inside the plugin, not in prompt.ts.
The legacy Apps page lists every non-hidden plugin (apps.ts:62), so placeholders and connected integrations carry `integration: <catalogId>` on their `AppRow` and Apps.tsx filters them out of its Apps group; the Integrations page owns them.

---

## 6. Packages

Common to all: repo rules (plugins first; no feature code in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts; generic hooks in their own commit); no provider or model-name test; tests on fakes; per-PR check is `pnpm typecheck && pnpm test:scoped --no-e2e` plus the package's own tests; server tests via heavy.sh; no real sign-in anywhere; reviews go to audit-1219/qa/reviews/INT-<n>-<k>.md; specs to audit-1219/qa/fix-INT-<n>.md. Worktree intg-<n>, branch feat/int-<n>-<slug>, from origin/build. Every new UI string goes through `t()`.

**Shared test kit (built in INT-2, reused by 3 to 8):** `SP/integrations/testkit.ts` (and a copy of the idea in `SP/mcp/testdata`): a fake MCP server (streamable HTTP, `tools/list` with annotations, a 401 with `WWW-Authenticate`) and a fake OAuth authorization server (discovery documents, DCR, authorize that calls the loopback function directly, token, rotating refresh, revoke, optional `iss`). Patterns exist in SP/mcp/oauth.test.ts:19 and S/mcp.test.ts. Nothing here contacts a real host.

**Order:** INT-1, INT-2, INT-3a, INT-3b, INT-4, then INT-5a, then INT-5b and INT-6 in parallel, then INT-7 and INT-8, INT-9 last.
**In-flight overlap:** QF-E2 (plugins core, registry and MCP sessions: `sweepSessions`) and QF-J (loopback state fix) in PACKAGES-R1. INT-1 to INT-4 all edit registry.ts, SP/mcp/index.ts or servers.ts, so **all of INT-1 to INT-4 start after QF-E2 merges**; INT-4 also starts after QF-J merges. If either is not merged, rebase and keep both sides. MA-4 (tool results and images) will also touch servers.ts: whichever merges second rebases.

### INT-1: two generic registry hooks (one commit each)

- **Worktree / branch:** intg-1, feat/int-1-registry-hooks
- **Findings:**
  - INT-1-1: `defaultPolicy` asks for every tool of an `mcp` plugin, so a read-only tool cannot default to Allow (SP/registry.ts:317-319).
  - INT-1-2: `register()` and `syncInstalled()` turn every installable app on for all Bots on first sight (registry.ts:135-140, :160-174), including a newly added MCP server (servers.ts:439 sets a `connection`, not hidden).
  - INT-1-3: the audit says a new server is off for every Bot. It is not (read; QA must confirm by test).
- **Required change:**
  - Commit 1: `defaultPolicy` returns Allow for a tool that its plugin declares `readOnly` and that is not in the plugin's outbound list; everything else about MCP stays Ask.
  - Commit 2: a manifest field `autoEnable?: false` (plugins/types.ts). `register()` and `syncInstalled()` skip `enableForAll` for it. `defaultOn()` still reads `defaultEnabled`.
  - No change for any existing plugin (none sets either).
- **Tests:** `SP/registry-hooks.test.ts` (new): readOnly MCP-provider tool defaults Allow; outbound readOnly stays Ask; a plugin with `autoEnable:false` is not added to any Bot on register or on boot; `defaultEnabled:true` plus `autoEnable:false` appears in `defaultIds()` only; every other plugin unchanged (existing registry and default-off tests stay green).
- **Blocking in review:** any integration or MCP name in registry.ts; a behaviour change for a plugin that sets neither field; the hook not in its own commit.
- **Depends on:** QF-E2 merged (registry overlap).
- **Files touched:** SP/registry.ts, SP/types.ts, SP/registry-hooks.test.ts.

### INT-2: MCP tool risk (annotations, separate label pin, classifier, server-side refusal)

- **Worktree / branch:** intg-2, feat/int-2-tool-risk
- **Findings:**
  - INT-2-1: `listTools` drops `annotations` (servers.ts:172-205).
  - INT-2-2: the pin hash ignores annotations (servers.ts:90-91).
  - INT-2-3: every tool is `write: true`; the only outbound signal is a word match (servers.ts:408, :438, :169).
  - INT-2-4: delete, invite and share tools are plain writes, and Skip would run them (feel.ts:511; approvals.ts:410-417).
  - INT-2-5: stale claim that MCP tools cannot be destructive or irreversible; they can (tools/types.ts:175, :209).
- **Required change:**
  - `McpTool.annotations` kept and size-capped, stored in `McpServer.labels` with its own `labelsHash`. `hashTools` is **unchanged**, so no stored server is parked on upgrade. Tightening applies at once; loosening parks the labels only (section 3).
  - Server-side refusal: `PUT /api/apps/:id/tools/:tool` in S/apps.ts answers 400 to Allow on a risky-class tool, and the gate treats an already stored Allow on a now-risky tool as Ask.
  - `SP/mcp/classify.ts` (new, pure): `classify(tool, { table?, trustHints }) -> class`, per section 3. `McpServer.trustHints?: boolean`; owner-only `PUT /api/apps/mcp/servers/:id/trust` (denyNonOwner, audited `mcp_trust_hints`).
  - `manifestFor` uses it (write, readOnly, destructive, irreversible, outbound, risk.floors); card `detail` shows the full body for send, post and share classes.
  - `AppTool` in PR/index.ts gains `class` so the UI can group.
  - The shared test kit.
- **Tests:** table-driven classifier (annotations present, absent, lying, verbs, table override, description false positive such as `API-post-page` read with trust); fake server: read with trusted hint has policy Allow and taints; same tool untrusted asks; a missing annotation asks; `delete_*` asks under Skip (floor) and under Auto goes to the owner; an old stored server (no labels) keeps working after upgrade, is not parked and keeps its hash; a tightening label applies at once; a loosening flip parks the labels only and the tool keeps its old class; PUT of Allow on a risky tool returns 4xx, and a stored Allow on a tool that becomes risky is overridden to Ask; name-verb cases `get_message`, `read_email`, `search_message` are reads, `send_message` is not; trust switch refused for a non-owner; tool-pin test in mcp.test.ts still passes.
- **Blocking in review:** a hint loosening without the trust flag or the owner switch; a missing annotation treated as a read; any `skipApproval` on an MCP tool; classification code outside SP/mcp or the integrations plugin; any change to `hashTools` output for existing tools; the UI as the only guard against Allow on a risky tool.
- **Depends on:** INT-1; QF-E2 merged.
- **Files touched:** SP/mcp/servers.ts, SP/mcp/classify.ts (+ test), SP/mcp/index.ts, S/apps.ts (policy route), PR/index.ts, SP/integrations/testkit.ts, S/mcp.test.ts (extend), S/mcphooks.test.ts (uses `hashTools`; add the unchanged-hash case).

### INT-3: the catalog plugin and entry-driven connect (two reviews: 3a, then 3b)

INT-3a = schema, data, `GET /api/integrations`, Recommended removal, comment fixes (worktree intg-3a, branch feat/int-3a-catalog). INT-3b = `connectRemote` extraction, placeholders, adoption of servers already added, `AppRow.integration` (worktree intg-3b, branch feat/int-3b-connect). Each bullet below is tagged 3a or 3b. INT-3b depends on INT-3a.

- **Worktree / branch:** intg-3a, feat/int-3a-catalog; intg-3b, feat/int-3b-connect
- **Findings:**
  - INT-3-1: no entry carries OAuth, scopes, risky tools or account hints; the Recommended entries ask for pasted keys or a local package (SP/recommended/catalog.ts:31-37; stale comment :10).
  - INT-3-2: the Atlassian entry uses an SSE URL the client cannot speak (catalog.ts:33; no SSE transport anywhere, audit 1.1).
  - INT-3-3: the add flow lives in one route handler (SP/mcp/index.ts:86-130), not callable from another plugin.
  - INT-3-4: `index.ts:104` comment says connect is open to every principal; it is owner-gated (S/apps.ts:105-106). Fix the comment.
  - INT-3-5: not-connected apps cannot be suggested because no plugin exists for them (section 5.3).
- **Required change:**
  - **3a:** new plugin `SP/integrations/`: `catalog.json`, `schema.ts`, `index.ts`; serves `GET /api/integrations` (catalog merged with state, owner-only for details, no tokens). Data: wave 1 entries (section 1.3) and the status table entries as `needs` stubs. Remove the duplicated MCP rows from the Recommended catalog; `hasMcp()` (recommended/resolve.ts) matches by integration id **or, as today, by URL or package** (old records have no id). Fix the stale comments (catalog.ts:10, index.ts:104).
  - **3b:** placeholders registered at `migrate`, and `connect` steps for the placeholder id. Extract the connect approve logic of `SP/mcp/index.ts` into an exported `connectRemote(ctx, o)` in servers.ts; both the generic dialog and the catalog call it. Catalog connections use the strict transport and public-host rule of package servers. `McpServer.integration?: { id, variant?, v }`; `manifestFor` sets `autoEnable: false`, `defaultEnabled` from the integration's "New Bots" setting, and `hidden: false` with `AppRow.integration` (S/apps.ts row field).
  - **3b, adoption of servers the owner already added (upgrade path):** `freeId` (SP/mcp/index.ts:16-22) only checks stored servers, so a hand-added "Linear" already holds the id `linear`, and a placeholder `mcp:linear` would collide with its real manifest (both "Connected" and "Connect" would show, and a second Connect would create `linear-2`). Therefore: (1) on boot (`migrate`), a stored server whose normalized URL (lowercase host, no trailing slash, no default port) equals a catalog `server.url` or variant URL gets `integration: { id, v }` set, with no re-sign-in; it **keeps its existing id**, Bot toggles, tool policies and tokens. (2) The placeholder takes the id of the adopted stored server when one exists, so no second manifest is registered. (3) `freeId` also treats every catalog id as taken, so a new custom server named like an entry cannot shadow a placeholder. (4) `hasMcp` keeps URL and package matching and adds the integration id.
- **Tests:** schema (bad URL, http, private host, duplicate id, unknown risky class, secret in entry all rejected); full connect through the kit (start, finish, review with classes, approve, record has `integration`, hash pinned); a catalog entry cannot connect to any other host or issuer; placeholder replaced on connect and restored on disconnect; connected integration is not on any Bot afterwards (INT-1) and appears in `defaultIds()` only when "New Bots" is On; Recommended no longer offers the removed rows; `GET /api/integrations` has no token, URL query or client secret in any response. 3b adoption tests: an existing hand-added Linear server upgrades in place (gains `integration`, keeps its id, Bot toggles, tool policies and sealed tokens, no second `mcp:linear` placeholder, one card shows Connected, not both); a catalog id is never handed out by `freeId`; a custom server with a different URL is not adopted; adoption runs once and is stable on the next boot.
- **Blocking in review:** a vendor name in a core file; a secret or client secret in catalog.json; a catalog entry bypassing the public-host rule; connect possible for a non-owner; the generic Add dialog behaviour changed.
- **Depends on:** INT-1, INT-2 (3a also QF-E2 merged; 3b after 3a).
- **Files touched:** 3a: SP/integrations/* (new), SP/recommended/catalog.ts, SP/recommended/resolve.ts (+ test), PR/index.ts. 3b: SP/integrations/*, SP/mcp/index.ts, SP/mcp/servers.ts, S/apps.ts (row field), PR/index.ts.

### INT-4: client strategies and the connection lifecycle

- **Worktree / branch:** intg-4, feat/int-4-oauth-life
- **Findings:**
  - INT-4-1: registration order has no shipped public client slot (oauth.ts:199-207); CIMD is off and unverified (oauth.ts:162-178).
  - INT-4-2: the loopback closes on the first `/callback` whatever its state (D main/loopback.ts:14-27; r2-integrations item 09, in QF-J). A stray request ends a sign-in.
  - INT-4-3: `revoke` returns nothing, so the UI cannot say whether the vendor revoked (oauth.ts:347-366).
  - INT-4-4: sign-out keeps the entry and client; remove (servers.ts:533) deletes the record. Integrations need one Disconnect that revokes, deletes tokens and client, and keeps the placeholder.
  - INT-4-5: no keep-alive or lapse notice (audit gap 12).
  - INT-4-6: a vendor with a fixed redirect cannot be served (random port only, loopback.ts:8-40).
- **Required change:** `client` strategies from the entry in `startSignIn` (oauth.ts); optional `redirectPorts` through `startLoopback`; revoke result type; Disconnect route and audit event; token-response and id_token account label, optional account tool call (fixed input, escaped, owner only); daily refresh job and one notify per lapse; scopes read first with write step-up; a state check on the loopback is confirmed fixed by QF-J, else done here.
- **Tests:** on the kit: DCR path, static public client path, CIMD path (server advertises support), `byo` path; step-up on `insufficient_scope` capped at 3; rotating refresh serialised under two simultaneous calls; refresh refused marks needs sign-in once and notifies once; Disconnect revokes (vendor 200), reports not revoked on 500, deletes tokens (sealed blob gone), restores the placeholder; account label from token response; account tool text escaped and capped and absent from the model context; stray `/callback` does not end sign-in (after QF-J).
- **Blocking in review:** a token, refresh token or client secret in any response, log, audit row or UI string; a shipped client secret; an agent or test path that signs in to a real host; account text reaching the model.
- **Also:** the `reachable` flag and the "Cannot reach <Name>" state (section 2.5), with a test that a network error or 5xx sets it and does not set `needs_connection`.
- **Depends on:** INT-3b; start after QF-E2 and QF-J merge.
- **Files touched:** SP/mcp/oauth.ts, SP/mcp/oauth.test.ts, SP/integrations/*, D main/loopback.ts, D main/ipc.ts (ports argument only).

### INT-5: Settings > Integrations UI (two reviews: 5a, then 5b)

INT-5a = nav entry, settings registry rows, the page, the card grid and the Connect dialog (worktree intg-5a, branch feat/int-5a-page). INT-5b = card detail, grouped tools (`AppTool.class`), the Apps-page filter, e2e and the five-mode screenshots, with the card-detail and grouping tests (worktree intg-5b, branch feat/int-5b-detail). 5b depends on 5a. Settings pages tests and i18n for each part ship with that part. The test list and e2e below are split the same way.

- **Worktree / branch:** intg-5a, feat/int-5a-page; intg-5b, feat/int-5b-detail
- **Findings:**
  - INT-5-1: no one-click surface: six steps in a dialog (audit 1.6, AddMcpDialog.tsx; Apps.tsx:123).
  - INT-5-2: Recommended cards for MCP open the generic dialog with a note about a pasted token (Apps.tsx:99-105).
  - INT-5-3: per-tool Segmented has no grouping and allows Allow on risky tools (AppDetail.tsx POLICIES).
- **Required change:** the page, nav entry, registry rows and search keywords, card grid, card detail and the Connect dialog (section 5.1); the Apps group hides integrations; copy goes through `t()` and the English catalog; `AppTool.class` grouping; risky rows Ask or Block only (the server refusal is owned and tested by INT-2, S/apps.ts; INT-5b only shows the UI and handles the 400).
- **Tests:** component tests for the card states (not connected, connecting, connected, needs sign-in, review changes, unverified, needs vendor app); settings registry and pages tests updated on purpose; uiRatchet test green; e2e `e2e/pr/feat-int-5-ui.spec.ts` against the fake server on its own PORT and data root (never 4000); keyboard path and focus ring; screenshots in glass-light, glass-dark, solid-dark, plus reduce transparency and increase contrast via the native-Mac capture tool (ports 46100-46149), checked with the Read tool.
- **Blocking in review:** a raw `<button>`, hand-rolled popover, native `title`, free text for a known set, hard-coded colour or radius, a new blur layer, Allow offered for a risky row, English-only strings.
- **Depends on:** INT-3b, INT-4 (5a); INT-5a (5b).
- **Files touched:** D/pages/Integrations.tsx (new), D/pages/Settings.tsx, D/lib/nav.ts, D/pages/Apps.tsx, D/components/apps/*, PR/settings-registry.ts, PR/settingsNames.ts, desktop i18n catalog, tests.

### INT-6: availability, defaults and the in-chat prompt

- **Worktree / branch:** intg-6, feat/int-6-availability
- **Findings:**
  - INT-6-1: no choice of which Bots get a new integration (INT-1-2); no "New Bots" default.
  - INT-6-2: placeholders are not in the not-connected list unless the list includes them (section 5.3); unverified.
  - INT-6-3: the Bot's computer boundary for integration tokens has no test.
  - INT-6-4: BotEditor.tsx:150 lists apps flat.
- **Required change:** the "Turn on for" step and the "New Bots" setting (stored in the integrations plugin, feeding `defaultEnabled` and a re-register); an "Integrations" heading and manage link in the Bot editor; connect card opens the card with auto-start; ensure placeholders are suggestable and appear in the Bot's not-connected list; no unprompted card on routine or heartbeat turns (existing rule, add a test).
- **Tests:** connect from a chat card turns it on for that Bot only; Settings connect with "none" leaves every Bot off; "all Bots" sets all; new Bot gets it only when "New Bots" is On; placeholder suggested through `suggest`; no card on a routine turn; the box's env and mounts do not contain the token (fake box, fake integration); a tainted turn cannot enable an integration (cards are owner-only, `enable` action `ownerOnly`, core/connect.ts).
- **Blocking in review:** a Bot gaining an integration without an owner click; any prompt.ts, loop.ts or snapshot.ts edit; a card on an unattended turn.
- **Depends on:** INT-3b, and INT-5a for the card target (INT-6 runs in parallel with INT-5b, after 5a merges).
- **Files touched:** SP/integrations/*, SP/mcp/servers.ts (defaultEnabled from setting), D/components/BotEditor.tsx, D/pages/Integrations.tsx, tests.

### INT-7: coding tabs through the gateway

- **Worktree / branch:** intg-7, feat/int-7-coding
- **Findings:**
  - INT-7-1: coding sessions run MCP inside the agent process with the separate `code_mcp_servers` list (SP/code-mcp/model.ts:30-60); the Tabs card gate does not apply there.
  - INT-7-2: the gateway keeps vendor tokens out of agent configs but forwards any call (gateway.ts:12-20, :38).
- **Required change:** the "Coding tabs" switch offers a connected integration to the coding list through the gateway wire only (never the raw URL or token); the gateway filters `tools/list` to the read set and refuses a risky tool by name unless the per-integration "allow changes" switch is on; the switch is unavailable (with the reason) while the gateway is off; approval signature rules of code-mcp stay.
- **Tests:** gateway on: config has only the HMAC token; reads listed; a risky `tools/call` refused with an audit row; switch off removes it from the next session; gateway off: not offered; token never in a session config file.
- **Blocking in review:** a vendor token in any session config; a risky tool callable by default; the gateway turned on implicitly.
- **Depends on:** INT-3b, INT-5a.
- **Files touched:** SP/code-mcp/gateway.ts, SP/code-mcp/model.ts, SP/integrations/*, D/pages/Integrations.tsx, tests.

### INT-8: iOS status

- **Worktree / branch:** intg-8, feat/int-8-ios
- **Findings:**
  - INT-8-1: iOS AppsView shows apps but nothing about unverified, needs sign-in or the Mac-only sign-in (ios/Boathouse/Views/Parity/AppsView.swift; loopback is Electron-only, audit 1.2).
- **Required change:** additive `AppRow.integration` decoded in BoathouseKit; status rows with the account and an Unverified label; a "Sign in on your Mac" request the server records (owner-only) and the desktop shows as a banner on the card; no OAuth on the phone.
- **Tests:** server test for the request record and its owner-only route; `swift test --package-path ios/BoathouseKit` decode test; simulator build of the app target as the QF-F2 spec did; never sign anything, never a real device.
- **Blocking in review:** any sign-in started from the phone; a token or URL query in the DTO.
- **Depends on:** INT-3 (INT-5 for the banner).
- **Files touched:** PR/index.ts, SP/integrations/*, ios/BoathouseKit, ios/Boathouse/Views/Parity/AppsView.swift.

### INT-9: optional signed catalog updates and registry discovery (off by default)

- **Worktree / branch:** intg-9, feat/int-9-updates
- **Findings:** the catalog changes only with a release (audit gap 6); the official registry is a preview aggregator feed (research section 5).
- **Required change:** a signed catalog fetch (package signing code) the owner turns on, shown as "Catalog updated <date>"; registry search in Dev mode only, results prefill the custom dialog after the seven trust checks, hourly cache at most.
- **Tests:** a bad signature, a non-vendor namespace, an http URL, a private host and a package-only entry are all refused; offline leaves the bundled list.
- **Blocking in review:** the registry becoming the default source; an unsigned update applied; a registry entry becoming a one-click tile.
- **Depends on:** INT-3.
- **Files touched:** SP/integrations/*, SP/packages/signing.ts (read only use), D/pages/Integrations.tsx.

---

## 7. Owner decisions (recommended default first)

| # | Question | Recommended default |
|---|---|---|
| D1 | Slack: how does it connect? The hosted server accepts only Marketplace or internal apps. | Ship the guided "bring your own Slack app" card now; start a Slack Marketplace listing as an owner action in parallel (it is not code and an agent cannot do it). When the listing is approved, flip the entry to a shipped public client. Risk: the byo card relies on Slack accepting an `http://127.0.0.1:<port>/callback` redirect, which the research marks unconfirmed (Q6). If Slack refuses loopback redirects, byo cannot work at all without a hosted relay, and the card is dropped until the Marketplace listing exists. |
| D2 | Where is the Tabs OAuth client metadata (CIMD) document hosted? Tabs has no public host (oauth.ts:162-178). | A stable https URL the owner controls (a static file; GitHub Pages of the Tabs repo is enough), set in the existing setting. Until then DCR carries Notion and Linear. |
| D3 | Register Tabs as an OAuth app with vendors that need one (Slack, Asana, HubSpot, Google verification, Microsoft Entra)? | No, except the Slack listing in D1. Everything else stays `byo` or unlisted. |
| D4 | Pasted-token fallbacks (GitHub token, Linear key, Notion local package) against the 2026-11-28 "no pasted keys" direction. | OAuth wherever the vendor has it. Keep the GitHub token entry (no OAuth path confirmed). Remove the Notion local package, the Linear key note and the Sentry local package from Recommended when the OAuth entries ship. |
| D5 | Under Skip, should delete, invite and share tools ask? (Audit open question 3.) | Yes, through the `outbound` list and the existing send floor; no new kernel floor category. Send and post already ask. |
| D6 | Do reads run without a card? | Only when trusted: catalog `trustReadOnlyHints` after the owner's manual QA, or the per-integration owner switch. Otherwise Ask. Reads still taint the turn. |
| D7 | Two Linear connections (Issues plugin key, SP/issues/linear.ts, and the MCP integration). | The MCP integration is canonical for chat Bots. Leave the Issues plugin as is for coding tabs, and add a hint pointing at Integrations. No merge in release 1. |
| D8 | Default availability on connect. | None, then an explicit "Turn on for" choice. From a chat's Connect card: that Bot only. "New Bots" starts Off. |
| D9 | Coding tabs and integrations. | Off by default, gateway required, reads only unless the owner flips "Also allow changes in coding tabs". |
| D10 | Remote catalog updates and MCP Registry discovery. | Bundled list only in release 1. INT-9 later, off by default; registry in Dev mode. |
| D11 | Brand marks. | Use the existing bundled marks and favicons from `homepage` (AppIcon), no new logo assets. |
| D12 | Sign-in from the phone or web. | No. iOS shows status and a "sign in on your Mac" request. No device-code flow. |
| D13 | Test workspaces for the manual QA lines. | The owner creates throwaway workspaces (Notion, Linear, Sentry, Airtable) and does the sign-ins; agents never do. |
| D14 | Atlassian, Figma, Microsoft, Asana, HubSpot. | Not offered; status table only. Revisit if the vendors open a path. |

---

## 8. Manual QA lines (the owner, real accounts, throwaway workspaces)

Everything above runs on fakes. These cannot, and the PR says "unverified" until they pass.

- Q1: connect Notion, then Linear (both variants), Sentry, Airtable: DCR succeeds, `resource` and `iss` accepted, scopes shown, tools reviewed.
- Q2: the account label shows the right workspace or user; note the real token-response fields and, if needed, an account tool name for `account.tool`.
- Q3: real tool names versus the table: every tool lands in the class a human would pick; a read with a read-only annotation runs without a card only after trusting; a send, post, delete and invite each ask, including under Skip.
- Q4: refresh survives past an access token's lifetime (Notion about 8 h); an idle Linear connection survives a day with the keep-alive.
- Q5: Disconnect revokes where the vendor supports it, and the vendor's own page shows Tabs removed; otherwise the card's wording matches what happened.
- Q6: the Slack bring-your-own-app card works with a real internal app (D1).
- Q7: a prompt-injection page read by a Bot cannot post to Slack or edit Notion without a card showing the exact text.
- Q8: one real in-chat Connect prompt from a Bot that was asked to use an unconnected service.

---

## 9. Changes after check (review: integrations-1220/3-check.md)

Each issue was checked against CODE (int-base-1220) before acting.

1. **[major] Existing owners: id collision, no adoption. Accepted.** Verified: `freeId` (SP/mcp/index.ts:16-22) builds `taken` from `servers(ctx).list()` only, so placeholders are invisible to it; `hasMcp` matches by URL or package (recommended/resolve.test.ts:45-50). Changed: INT-3b gets a one-time adoption by normalized URL (keeps id, toggles, policies, tokens), the placeholder uses the stored id, `freeId` reserves catalog ids, `hasMcp` keeps URL and package matching; tests added.
2. **[major] Hash v2 parks every existing server. Accepted.** Verified: a hash mismatch in `connect` stores `pending` and throws until the owner accepts (servers.ts:283-294; `acceptChanges` at :506-523). Changed: `hashTools` stays unchanged; annotations go in a separate `labels` field with `labelsHash`; tightening applies at once, loosening parks labels only and keeps the stricter class; old servers keep working (section 3, INT-2). `mcphooks.test.ts` (uses `hashTools`) added to the INT-2 files with an unchanged-hash case.
3. **[major] INT-3 and INT-5 too big. Accepted.** Split into INT-3a/3b and INT-5a/5b as the review proposed, with their own branches, tests and dependencies; order line updated.
4. **[major] No package owns server-side refusal of Allow on risky tools. Accepted.** Verified: the policy route (S/apps.ts:89-103) accepts any of allow, ask, block with no class check. Changed: INT-2 owns a 400 on Allow for a risky tool, overrides a stored Allow to Ask at gate time, lists S/apps.ts and tests both; INT-5b only shows the UI.
5. **[minor to major] Name-verb over-tightening. Accepted.** Changed: verbs apply to the leading verb only, `message` and `email` dropped, table mandatory per shipped entry; tests for `get_message`, `read_email`, `search_message`.
6. **[minor] Dependencies and overlap. Accepted.** INT-2 to INT-4 now wait for QF-E2 (all edit registry.ts, SP/mcp/index.ts or servers.ts); MA-4 overlap noted; INT-6 depends on INT-3b and INT-5a and runs parallel to INT-5b; mcphooks.test.ts listed (verified it imports `hashTools`).
7. **[minor] Account tool call. Accepted.** Section 2.4 now requires the tool be in `tools.reads`, states it runs outside any turn so it taints no chat, is audited, and has a test that it never raises a card.
8. **[minor] Failure states. Accepted.** Added "Cannot reach <Name>" with Retry and a `reachable` flag (section 2.5, INT-4 with test); added that a vendor URL change needs a release and the custom server path is the workaround.
9. **[minor] Line citation. Accepted.** Verified in tools/types.ts: `irreversible` is at :175 and `destructive` at :209. Section 0 table fixed.
10. **[minor] Slack loopback risk. Accepted.** Added to D1: if Slack refuses `http://127.0.0.1` redirects the byo card cannot work without a hosted relay and is dropped (Q6 still covers it).

Declined: none. Not verified against a live vendor (UNVERIFIED stays): Slack's redirect rule and the real tool names.
