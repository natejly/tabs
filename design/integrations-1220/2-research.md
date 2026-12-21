# Integrations research: how Tabs can connect to Slack, Notion, Linear and others (checked 2026-12-20)

Question from the owner: can Tabs add integrations to Slack, Notion, Linear, etc.? Short answer: yes, through remote MCP servers. The cost is client registration. Many vendors do not accept an unknown desktop client, so the work is mostly an auth-strategy problem. A search-result summary was my only source for items marked (search); everything else was read on the vendor or spec page. "Unconfirmed" means I could not verify it on a primary page.

## 1. Headline findings

1. The current MCP spec revision is 2026-07-28 (current, per modelcontextprotocol.io/specification/versioning, checked 2026-12-20). Client ID Metadata Documents (CIMD) are the preferred registration method. Dynamic client registration (DCR) is deprecated but still allowed.
2. Registration is the real gate. Three groups:
   - Open to any client (DCR or CIMD works): Notion, Linear, Sentry, Airtable, Supabase (search), Vercel (search), Atlassian Trello (search), Todoist (search).
   - Needs a pre-registered app, which the owner creates once and Tabs ships (or each user creates): Slack (Marketplace or internal app only), Asana (MCP app type), Google Workspace (own OAuth client, no DCR), HubSpot (MCP connector with fixed client), Microsoft (Entra app plus admin consent).
   - Allow-listed by the vendor: Figma (catalog only, 403 on DCR for unlisted clients), Atlassian Rovo (admin-maintained supported-domains list; no published vendor application path).
3. The official MCP Registry is a catalog for aggregators, not for host apps (its own docs say so). Tabs can use it as a discovery hint only, with trust checks (section 5).
4. Prompt injection through fetched content is the main unsolved risk. Every write tool (send, post, create, delete) needs a human confirmation in Tabs, and read-only endpoints should be the default where the vendor offers one.

## 2. Full coverage table

Columns: Server and transport | Auth and registration | Third-party desktop client access | Tools (read / write, risky writes) | Fallback | Status and limits.

### Slack
- **Server:** official hosted, `https://mcp.slack.com/mcp`, Streamable HTTP only (SSE not supported).
- **Auth:** confidential OAuth with user tokens: authorize at `slack.com/oauth/v2_user/authorize`, token at `slack.com/api/oauth.v2.user.access`. No DCR. PKCE available (recommended for desktop). RFC 8414 discovery files exist on mcp.slack.com. The MCP client must be backed by a registered Slack app with a fixed app ID. Redirect rules not stated on the page (unconfirmed).
- **Access:** only Marketplace-published apps and internal apps can use the server; unlisted apps are refused. So Tabs needs either a Marketplace listing (Slack review) or each user/workspace creating an internal app. Workspace admins can approve or deny each MCP client app. Plan requirement for the server itself: unconfirmed (the Slackbot-as-client help page lists Pro, Business+, Enterprise; another help page says all plans).
- **Scopes (user token):** read: `search:read.*`, `*:history`, `*:read`, `users:read(.email)`, `files:read`, `canvases:read`, `lists:read`, `pins:read`, `reactions:read`, `emoji:read`, `todos:read`. Write: `chat:write`, `*:write`, `reactions:write`, `pins:write`, `canvases:write`, `lists:write`, `todos:write`, `files:write`.
- **Tools:** read: search messages, files, users, channels; read channels, threads, canvases; list members, pins, reactions. Write: send and schedule messages (RISKY), create channels, add reactions, pin, create and update canvases, upload files, create and update lists and to-dos.
- **Fallback:** Slack Web API with a user-created internal app and token. Same approval path.
- **Status and limits:** GA status not stated on the page (unconfirmed). Per-tool Web API rate tiers (Tier 2 about 20/min, Tier 3 about 50/min, Tier 4 about 100/min); message search and send have their own limits.
- **Sources:** docs.slack.dev/ai/mcp-server; docs.slack.dev/ai/slackbot-mcp-client/admin-approval (search).

### Notion
- **Server:** official hosted, `https://mcp.notion.com/mcp`, Streamable HTTP (recommended); `/sse` exists for older clients (search). The local `@notionhq/notion-mcp-server` is no longer actively maintained (search).
- **Auth:** OAuth 2.0 authorization code with mandatory PKCE (S256). Supports CIMD (publish a metadata document, use its HTTPS URL as client_id) and DCR via the advertised registration endpoint. Requires `resource=https://mcp.notion.com/mcp` and validation of `iss`. Redirect URIs are registered at DCR; HTTPS recommended; localhost handling not stated (unconfirmed). No MCP scopes listed. OpenID identity scopes are granted only to clients Notion allows. Access tokens about 8 hours, refresh tokens rotate on every use (serialize refreshes).
- **Access:** open to any client via CIMD or DCR; no partnership needed. Plan and admin requirements: unconfirmed; Notion has admin controls for MCP (help page linked from docs).
- **Tools (categories only; no per-tool page was readable):** read: search workspace, read pages, databases, files, users. Write: create and edit pages, comments, manage databases and views, upload files, delegate to Custom Agents. Delete and move tools: unconfirmed.
- **Fallback:** Notion public API with an internal integration token, or a public OAuth integration the owner registers.
- **Status and limits:** hosted server is the recommended path. Rate limits not found on the docs read (unconfirmed).
- **Sources:** developers.notion.com/guides/mcp/build-mcp-client; developers.notion.com/guides/mcp/mcp-supported-tools; developers.notion.com/docs/mcp.

### Linear
- **Server:** official hosted, read-write `https://mcp.linear.app/mcp`, read-only `https://mcp.linear.app/mcp/readonly`. Streamable HTTP; legacy `/sse` is gone.
- **Auth:** OAuth 2.1 with dynamic client registration for interactive setup, or `Authorization: Bearer` with an OAuth token or API key. Read-only can also come from the `read` scope or a read-only API key. Standard OAuth connections have a 25-day refresh window. Scopes for apps: `read` (default), `write`, `issues:create`, `comments:create`, `admin`, `app:assignable`; PKCE S256 supported; `actor=app` for agent identity.
- **Access:** open, no allow-list found. Managed authorization for ChatGPT, Claude and Okta needs admin access (not relevant to Tabs).
- **Tools:** find, create and update issues, projects, comments, documents. Risky writes: issue and comment creation or update; no delete tool confirmed (unconfirmed).
- **Fallback:** GraphQL API with an OAuth app or personal API key.
- **Status and limits:** follows MCP authenticated remote spec 2025-03-26 per its docs (older than the current spec); limits not stated.
- **Sources:** linear.app/docs/mcp; linear.app/developers/oauth-2-0-authentication.

### GitHub
- **Server:** official hosted, `https://api.githubcopilot.com/mcp/`; per-toolset paths `/x/{toolset}`; header `X-MCP-Toolsets`. Streamable HTTP. A local server also exists (github/github-mcp-server).
- **Auth:** OAuth by default (supported hosts: VS Code, Visual Studio, JetBrains, Xcode, Eclipse) or a PAT in `Authorization: Bearer`. Whether a new third-party client can run OAuth against the remote server (DCR or CIMD) is unconfirmed; OAuth App enablement per host is an org setting. Safest for Tabs: PAT or a GitHub OAuth app the owner registers (fallback).
- **Access:** available to all GitHub users regardless of plan. Copilot Business or Enterprise members need the "MCP servers in Copilot" policy enabled; Enterprise Managed Users have PATs off by default.
- **Tools:** toolsets include repos, issues, pull_requests, actions, code_security, dependabot, discussions, gists, notifications, orgs, projects, users, and more. Read-only mode: append `/readonly` or set `X-MCP-Readonly: true`. Risky writes: merge or close PRs, create issues and PRs, push or edit files, actions run controls.
- **Fallback:** REST or GraphQL API with an OAuth app or fine-grained PAT.
- **Status and limits:** GitHub's guide gives no formal status; the Visual Studio MCP page is labelled preview. Lockdown header hides public-issue content from users without push access (best effort, not a security boundary).
- **Sources:** docs.github.com (set up the GitHub MCP server); github.com/github/github-mcp-server docs/remote-server.md.

### Google Workspace (Gmail, Calendar, Drive, Docs; also Chat and People)
- **Server:** official hosted, Streamable HTTP: `gmailmcp.googleapis.com/mcp/v1`, `drivemcp.googleapis.com/mcp/v1`, `calendarmcp.googleapis.com/mcp/v1`, `docsmcp.googleapis.com/mcp/v1`, `chatmcp.googleapis.com/mcp/v1`, `people.googleapis.com/mcp/v1`.
- **Auth:** OAuth 2.0 with your own client ID and secret created in Google Cloud. The client must be marked "Use this client for an AI-powered agent". DCR is not supported. Scopes include `gmail.readonly`, `gmail.compose`, `gmail.modify`, `drive.readonly`, `drive.file`, `calendar.events.readonly`, `calendar.events`, `documents`, `chat.messages.create` and others.
- **Access:** no vendor allow-list, but Tabs must ship (or users must create) a Google Cloud OAuth client. A shipped client that requests restricted scopes (Gmail, Drive broad) needs Google verification and possibly a security assessment (unconfirmed on the page read; known Google policy). Per-user own-client keeps it unverified but testing-mode limits apply (unconfirmed).
- **Tools:** read: Gmail `search_threads`, `get_thread`; Drive `search_files`, `read_file_content`; Calendar `list_events`; Docs `read_doc`; People `get_user_profile`. Write: Gmail `create_draft` (listed on the page; send is not listed there, but the Gmail connector in this environment exposes send and trash), Chat message and space creation (RISKY), Calendar event writes (page did not name the tool). Full tool lists are on each server's reference page (not read).
- **Fallback:** the same Google REST APIs with the same OAuth client.
- **Status and limits:** the six servers are generally available; Classroom and Universal Search are Developer Preview. Chat writes need a configured Chat app. Limits: unconfirmed.
- **Sources:** developers.google.com/workspace/guides/configure-mcp-servers.

### Microsoft 365 (Outlook, Teams, OneDrive)
- **Server:** Microsoft-hosted servers exist under Agent 365 (Mail, Calendar, Teams, SharePoint, OneDrive, User, Word), all labelled preview and "legacy, for testing and backward compatibility". New projects are told to use Work IQ MCP (one endpoint, 10 generic tools). Both depend on tenant, licensing (Microsoft 365 Copilot licence, from a third-party listing) and admin approval. Endpoint URLs and per-tool lists: unconfirmed.
- **Auth:** Entra ID (Azure AD) OAuth; each server maps to a permission on the Agent 365 app, and an admin grants consent. DCR or CIMD: unconfirmed; assume a registered Entra app.
- **Access:** not an open third-party client path today; needs tenant admin approval and licensing. Personal Microsoft accounts: unconfirmed.
- **Tools:** Mail (create, send, reply, update, delete: RISKY), Calendar (create, update, cancel, invitations: RISKY), Teams (chats, messages, channels, members: RISKY), OneDrive and SharePoint (files, folders, sharing: RISKY), plus reads.
- **Fallback (recommended):** Microsoft Graph REST API with an Entra app registration the owner creates (delegated scopes such as Mail.Read, Mail.Send, Calendars.ReadWrite, Files.ReadWrite, Chat.Read; MSAL with loopback redirect and PKCE). Community Graph-based MCP server: Softeria `ms-365-mcp-server` (open source, local; review before running; refs-style untrusted code).
- **Status and limits:** preview. Limits: Graph throttling applies (not read).
- **Sources:** learn.microsoft.com/microsoft-agent-365/tooling-servers-overview (updated 2026-11-19).

### Atlassian (Jira and Confluence; also Bitbucket, Jira Service Management)
- **Server:** official hosted Rovo MCP, `https://mcp.atlassian.com/v2/mcp` (docs); an older recommended `/v1/mcp/authv2` and the `/v1/sse` endpoint (SSE support ends after 2026-06-30, now past) appear in search results. Treat v2 as current.
- **Auth:** OAuth 2.1 recommended; API token only if an org admin enabled it, and tokens bypass the domain check. DCR: unconfirmed on the page read.
- **Access:** admins control which client domains are allowed (a "supported domains" list; custom entries capped at 20; localhost is covered). A community reply says there is no published vendor application for a third-party client; Atlassian suggests the Ecosystem Developer Portal or having each customer admin add the domain (community reply, not official). So Tabs is not guaranteed to work out of the box.
- **Tools:** search and summarize Jira, Confluence, JSM, Bitbucket; create and update work items and pages (RISKY: bulk edits, comments, transitions). Per-tool list not read.
- **Fallback:** Jira and Confluence Cloud REST APIs with an OAuth 2.0 (3LO) app the owner registers, or user API tokens.
- **Status and limits:** a community post announces GA (title only, unread); Rovo credit usage applies (1 to 10 credits for most enriched calls).
- **Sources:** developer.atlassian.com/cloud/rovo-mcp/guides/getting-started; support.atlassian.com (understand and control Atlassian MCP server); community.developer.atlassian.com thread 103271.

### Asana
- **Server:** official hosted V2, `https://mcp.asana.com/v2/mcp`, GA (forum announcement title). V1 was deprecated (shutdown date conflicting: 2026-05-11 vs August 2026).
- **Auth:** OAuth with a pre-registered "MCP app" created in the Asana developer console; add the exact redirect URL (for VS Code: `http://127.0.0.1:33418/` and `https://vscode.dev/redirect`). DCR is not supported. Tokens work only with the MCP server. Resource-value mismatch (`/v2` vs `/v2/mcp`) reported on the forum.
- **Access:** any client can work if its user (or the owner) registers an MCP app; workspace admin may need to allow the app in app management. A forum request exists asking Asana to allow another client's redirect after DCR was refused, confirming no open registration.
- **Tools:** tasks, projects, comments, search; risky writes: create, update, delete tasks and comments (full list not read).
- **Fallback:** Asana REST API with an OAuth app or personal access token.
- **Sources:** developers.asana.com/docs/integrating-with-asanas-mcp-server; developers.asana.com/docs/connecting-mcp-clients-to-asanas-v2-server (search).

### Figma
- **Server:** official remote at `mcp.figma.com` (path unconfirmed); a local desktop MCP server runs through Dev Mode.
- **Auth:** OAuth only; no PATs for the remote server; `mcp:connect` scope gated to supported clients during beta.
- **Access:** only clients in the Figma MCP Catalog can connect. Unlisted clients get 403 at DCR (Figma staff replies on the community forum). Path: join the waitlist or submit the client for review. Not available to Tabs today (unconfirmed whether Tabs is listed).
- **Tools:** read design context, code generation from frames; writes limited (unconfirmed).
- **Fallback:** the local Figma desktop MCP server (bypasses the remote allow-list per forum answers); Figma REST API with a PAT or an OAuth app (Figma OAuth apps are self-service; not checked here).
- **Status:** beta. Sources: developers.figma.com/docs/figma-mcp-server/remote-server-installation; forum.figma.com threads (search).

### Sentry
- **Server:** official hosted `https://mcp.sentry.dev/mcp`, Streamable HTTP with SSE fallback. Open source (getsentry/sentry-mcp).
- **Auth:** OAuth; works with Claude Code, Codex and Cursor out of the box; bearer-token header alternative. DCR or CIMD detail: unconfirmed.
- **Access:** open; no allow-list found. Organization admin policy: unconfirmed.
- **Tools (search):** about 16 tools: search issues and events, update issues, manage projects and teams, Seer analysis. Risky writes: issue status changes and assignment.
- **Fallback:** Sentry REST API with an internal integration token or OAuth app.
- **Sources:** docs.sentry.io/ai/mcp (search).

### Airtable
- **Server:** official hosted `https://mcp.airtable.com/mcp`, Streamable HTTP (third-party description).
- **Auth:** OAuth (recommended) with DCR (the created client then shows in Builder Hub), or a PAT in an Authorization header. Some orgs use one allow-listed static OAuth integration and an admin must allow-list the integration.
- **Access:** available on all plans; open to any DCR client unless the org restricts.
- **Tools:** read bases, tables, records; write (create, update, delete records: RISKY). Full list not read.
- **Fallback:** Airtable REST API with a PAT or OAuth integration.
- **Sources:** airtable.com/developers/agents/mcp/getting-started; support.airtable.com (using the Airtable MCP server).

### HubSpot
- **Server:** official remote `https://mcp.hubspot.com`, GA (changelog title "Remote HubSpot MCP server is now generally available").
- **Auth:** OAuth with PKCE required. Credentials come from a built-in HubSpot AI connector or a custom MCP connector the user creates in their account (an "MCP auth app"). Not open DCR as far as read: a pre-created connector is needed.
- **Access:** works for any client that supports PKCE once the user creates a connector; test in a test account first. Permission set follows the user.
- **Tools:** CRM objects (contacts, companies, deals, tickets): search and read, create and update (RISKY: bulk record edits). Full list not read.
- **Fallback:** HubSpot public API with an OAuth app or private app token.
- **Sources:** developers.hubspot.com (integrate with the remote HubSpot MCP server; changelog) (search).

## 3. One row each (second group; mostly from search results or aggregator pages, verify before building)

| Service | Server | Auth | Notes / status |
|---|---|---|---|
| Todoist | `https://ai.todoist.net/mcp` (Doist, official, remote) | OAuth | about 47 tools (aggregator); local `@doist/todoist-mcp` uses API token |
| Trello | `https://mcp.trello.com/v1` (Atlassian official) | OAuth 2.0 | read and write permission choice |
| Dropbox | No official server found | unconfirmed | fallback: Dropbox API OAuth app |
| Box | No official remote server confirmed in my results | unconfirmed | fallback: Box API OAuth app (Box does ship an open source MCP server; not verified here) |
| Zoom | No official server found in my results | unconfirmed | fallback: Zoom OAuth app |
| Discord | Only community servers (bot token) | bot token | no official; sending messages is risky |
| Stripe | `https://mcp.stripe.com` | OAuth or restricted API key | some tools preview; payment and refund tools are RISKY; use restricted keys, test mode first |
| ClickUp | `https://mcp.clickup.com/mcp` | OAuth | one source cites 100 calls/day (unconfirmed) |
| Monday.com | `https://mcp.monday.com/mcp` | OAuth or API token | `/sse` seen on older lists |
| Intercom | `https://mcp.intercom.com/mcp` (EU: `mcp.eu.intercom.com`) | OAuth | replying to customers is RISKY |
| Zendesk | no general Zendesk-hosted server confirmed; sources conflict (announced, early access) | unconfirmed | Zendesk docs describe an MCP client only |
| Salesforce | hosted servers under `api.salesforce.com` | OAuth via External Client App | Enterprise Edition or above (one source) |
| Cloudflare | `https://mcp.cloudflare.com/mcp` (older `bindings.mcp.cloudflare.com/sse`) | OAuth or API token | deletes and DNS or Worker edits are RISKY |
| Vercel | `https://mcp.vercel.com` | OAuth | beta per one source |
| Supabase | `https://mcp.supabase.com/mcp` | OAuth | supports project-scoped and read-only modes; SQL and migrations are RISKY |
| Canva | `https://mcp.canva.com/mcp` or `api.canva.com/connect/v1/mcp` (sources disagree) | OAuth 2.1 | may need directory install and pre-registered client |

Sources for this table: pulsemcp.com/servers/todoist; github.com/atlassian/trello-mcp-server; github.com/jaw9c/awesome-remote-mcp-servers; contextbolt.com and maarket.ai MCP roundups; supabase.com/blog/remote-mcp-server; zendesk support article 10497779528730. All third-party; none checked against the vendor's own docs. Treat every row as unconfirmed until the build step verifies the vendor page.

## 4. What the current MCP authorization spec requires of clients

Spec revision: **2026-07-28 is the current revision** (versioning page, checked 2026-12-20). The authorization page I read is the draft copy of the same text (its examples carry `MCP-Protocol-Version: 2026-07-28`). Earlier handshake revisions (2025-11-25 and before) still exist; many vendors implement them. Differences between draft and the 2026-07-28 final text: not checked.

Client requirements (MUST unless noted):
- **Protected Resource Metadata (RFC 9728):** clients MUST use it to find the authorization server (via the `resource_metadata` URL in the 401 `WWW-Authenticate` header). Servers MUST implement it.
- **Authorization server discovery:** clients MUST support both RFC 8414 and OpenID Connect discovery.
- **Client registration, in priority order:** CIMD (SHOULD support; the client's HTTPS URL is its `client_id`), pre-registered client, then DCR (RFC 7591: MAY, and deprecated as of 2026-07-28, kept for compatibility).
- **PKCE:** MUST be used (OAuth 2.1); clients should check that S256 is advertised (Notion's docs require this).
- **Resource indicators (RFC 8707):** clients MUST send `resource` in both the authorization request and the token request, set to the MCP server's canonical URI (no fragment, no trailing slash preferred), whether or not the AS supports it.
- **Issuer check (RFC 9207):** clients MUST record the AS issuer before redirecting and compare `iss` on the callback before sending the code to a token endpoint; reject if the metadata says `iss` is supported and it is absent.
- **Tokens:** `Authorization: Bearer` on every HTTP request; never in the URL query; never send a token to a server other than the one whose AS issued it. Clients MUST keep refresh tokens confidential; they MUST NOT assume refresh tokens will be issued; `offline_access` may be added only if the AS lists it.
- **Scopes:** use the `scope` from the 401 challenge, else all `scopes_supported`; on 403 `insufficient_scope`, re-authorize with the union of old and new scopes; limit retries to a few.
- **Redirect:** loopback and custom schemes follow OAuth 2.1; localhost redirects cannot prove which local process receives the code (CIMD spoofing risk); authorization servers are expected to warn the user.
- **URL safety (security best practices page):** only open `http(s)` authorization URLs (http only on loopback); reject `javascript:`, `data:`, `file:`; never open URLs through a shell; block private, loopback and link-local addresses when fetching OAuth metadata (SSRF), including redirect hops.

How established clients connect (partly search-based, weak on Cursor and VS Code):
- **Claude (web and Desktop custom connectors):** OAuth 2.0; the connector developer registers Anthropic's callback URL at their own AS, or the client uses a static client; Claude Code uses its own CIMD with a loopback redirect (search; page: claude.com/docs/connectors/building/authentication).
- **ChatGPT:** prefers CIMD (`https://chatgpt.com/oauth/client.json`), supports DCR; fixed redirect `https://chatgpt.com/connector_platform_oauth_redirect` when the AS supports RFC 9207, else a callback-specific URI; public directory by submission (developers.openai.com/plugins/build/auth.md).
- **Cursor:** supports OAuth and Streamable HTTP (Sentry docs mention Cursor 1.0+); registration details: unconfirmed.
- **VS Code:** remote servers with their own auth instructions; uses redirects `http://127.0.0.1:33418/` and `https://vscode.dev/redirect` (seen in Asana docs); has an MCP server marketplace and registry browse command; DCR/CIMD behaviour: unconfirmed (docs page read did not cover it). Servers need per-server trust prompts.
- Implication for Tabs: publish a CIMD document at a stable HTTPS URL owned by the owner, with a loopback redirect, and fall back to DCR, then to a built-in per-vendor pre-registered client (Slack, Asana, Google, HubSpot, Microsoft) where the vendor requires one. Shipping a client secret in a desktop app is not secret; use public-client PKCE where the vendor allows it, otherwise a small token-exchange backend.

## 5. The official MCP Registry

- URL: registry.modelcontextprotocol.io. **Status: preview** ("breaking changes or data resets may occur before general availability", mcp registry about page).
- Purpose: central metadata for public MCP servers, backed by Anthropic, GitHub, PulseMCP and Microsoft. REST API; OpenAPI spec for other registries to implement. Not self-hostable by design.
- Data: `server.json` with name (reverse DNS, such as `io.github.user/name` or `com.example/name`), version, description, repository, `remotes[]` (type `streamable-http` or `sse`, url, optional `headers[]` with isRequired and isSecret), package info, and `_meta` registry status (`active`, `isLatest`, timestamps). Live check (query for "slack"): the API returned entries only from third parties (Smithery, Wakeshift, WayStation), not Slack. Auth details are limited to header declarations; **OAuth scopes, DCR or CIMD support and client-allow-listing are not described.** Tabs must still run discovery (RFC 9728) against the URL.
- Intended use: the docs say it is meant for downstream aggregators and marketplaces; "host applications should consume other MCP registries... via a REST API conforming to the official registry's OpenAPI spec". So Tabs should not make the official registry its sole or live source. Option: use it as a search aid with a curated first-party allow-list of verified vendor entries shipped in Tabs.
- Trust checks if used:
  1. Accept only namespaces that match the vendor's own domain (`com.vendor/...`) or an owner-curated list; treat `io.github.*` entries as unverified.
  2. Require HTTPS and no redirect to a different registrable domain; block private and link-local addresses.
  3. Show the exact URL and the declared scopes at the consent screen; require the user to approve the connection.
  4. Ignore `packages` entries (npm, PyPI, Docker) unless the user explicitly installs a local server; the registry does not scan server code (it delegates to package registries and aggregators).
  5. Pin by URL after approval and re-prompt if the URL, issuer or tool list changes.
  6. Treat name, description and tool descriptions as untrusted text (tool poisoning).
  7. Cache with an hourly or slower refresh (the registry asks for infrequent pulls).

## 6. Known security problems and vendor mitigations

- **Prompt injection through fetched content.** Invariant Labs showed (May 2025) a malicious public GitHub issue making an agent leak private repo data through the GitHub MCP server; they said server-side patches cannot fix it. GitHub offers read-only URLs and a lockdown header (best effort), and toolset limiting. Mitigations: narrow tokens, read-only endpoints, confirmation for writes, no mixing private and public repo access in one session.
- **Data exfiltration via output channels.** A published advisory on the old Anthropic Slack MCP server showed link unfurling used to leak secrets in a posted message (server deprecated). Separate research (search; vendor responses unconfirmed) reports Notion, Linear and others auto-fetching attacker links on content creation. Mitigation for Tabs: show a diff of any message or page before sending, strip or neutralise auto-fetched URLs where possible, and warn on posts containing secrets or tokens.
- **Over-broad scopes.** The MCP security page names scope minimization: start with the 401 `scope`, add step-up consent only when needed, avoid wildcard scopes. Slack and Google offer fine-grained scopes; ask only for read scopes at connect and request write scopes when a write tool is first used.
- **Token theft.** Spec: store refresh tokens confidentially; no tokens in URLs; audience-bound tokens. For Tabs: keep tokens in the OS keychain (macOS Keychain) and never in plain config; Notion rotates refresh tokens each use, so serialize refreshes.
- **Confused deputy and mix-up attacks.** The spec says proxy servers need per-client consent; clients must validate `iss`. Localhost redirect impersonation is possible with CIMD; vendors are expected to show a warning.
- **SSRF and malicious authorization URLs** from a hostile MCP server (see section 4). Local MCP servers: require an explicit consent dialog that shows the exact command.
- **Vendor-recommended controls:** Linear (read-only endpoint, team scoping, managed authorization), Supabase (project-scoped and read-only), GitHub (read-only, toolsets, lockdown), Slack (admin approval per MCP server, IP allowlist applies), Atlassian (admin domain allow-list, IP allowlist), Notion (admin controls for MCP; reviewing OAuth identity).

## 7. Suggested Tabs approach (for the design step)

1. Build a generic remote-MCP connection manager first: RFC 9728 and 8414 discovery, CIMD then DCR then pre-registered, PKCE, `resource`, `iss` check, keychain token store, step-up scope handling. That covers Notion, Linear, Sentry, Airtable, Supabase, Vercel, Todoist, Trello with no per-vendor code.
2. Ship vendor presets (URL, scopes, read-only variant, risky-tool list) rather than free-form only.
3. Services needing a pre-registered app: decide per vendor whether the owner registers one Tabs app (Slack Marketplace review, Asana, Google verification, HubSpot, Microsoft Entra) or each user brings their own client ID. Those registrations are owner-only actions and cannot be done by an agent.
4. Treat Figma and Atlassian as "may require vendor or admin allow-listing"; show a clear message on 403.
5. Per-tool approval: reads auto-allowed, writes (send, post, create, delete, invite, payment) always confirmed, with a preview.

## 8. Unconfirmed items (consolidated)

Slack GA status and plan requirement; Slack redirect rules; Notion tool list, rate limits, plan and admin details; Linear delete tools and rate limits; GitHub remote-server OAuth for unknown clients; Google verification requirements for a shipped client and rate limits; Microsoft endpoints, licensing and DCR/CIMD; Atlassian DCR, GA, rate limits; Figma remote path and Tabs listing; Sentry DCR/CIMD; Asana full tool list; Cursor and VS Code registration behaviour; Box, Dropbox, Zoom, Zendesk, Discord official servers; all second-group endpoints (from aggregators); registry coverage beyond the three entries returned in one query.

## 9. Sources (checked 2026-12-20 unless noted)

- MCP versioning: https://modelcontextprotocol.io/specification/versioning
- MCP authorization (draft text, revision 2026-07-28 examples): https://modelcontextprotocol.io/specification/draft/basic/authorization
- MCP security best practices: https://modelcontextprotocol.io/docs/tutorials/security/security_best_practices
- MCP client registration: https://modelcontextprotocol.io/specification/draft/basic/authorization/client-registration
- MCP Registry about: https://modelcontextprotocol.io/registry/about ; API sample: https://registry.modelcontextprotocol.io/v0.1/servers
- Slack: https://docs.slack.dev/ai/mcp-server ; https://docs.slack.dev/ai/slackbot-mcp-client/admin-approval
- Notion: https://developers.notion.com/guides/mcp/build-mcp-client ; https://developers.notion.com/guides/mcp/mcp-supported-tools ; https://developers.notion.com/docs/mcp
- Linear: https://linear.app/docs/mcp ; https://linear.app/developers/oauth-2-0-authentication
- GitHub: https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp/set-up-the-github-mcp-server ; https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md
- Google Workspace: https://developers.google.com/workspace/guides/configure-mcp-servers
- Microsoft: https://learn.microsoft.com/microsoft-agent-365/tooling-servers-overview (updated 2026-11-19)
- Atlassian: https://developer.atlassian.com/cloud/rovo-mcp/guides/getting-started/ ; https://support.atlassian.com/security-and-access-policies/docs/control-atlassian-rovo-mcp-server-settings/ ; https://community.developer.atlassian.com/t/rovo-mcp-server-how-can-a-third-party-mcp-client-join-the-atlassian-supported-domains-list/103271
- Asana: https://developers.asana.com/docs/integrating-with-asanas-mcp-server ; https://developers.asana.com/docs/connecting-mcp-clients-to-asanas-v2-server
- Figma: https://developers.figma.com/docs/figma-mcp-server/remote-server-installation ; forum.figma.com threads on client registration and MCP product
- Sentry: https://docs.sentry.io/ai/mcp/
- Airtable: https://airtable.com/developers/agents/mcp/getting-started ; https://support.airtable.com/docs/using-the-airtable-mcp-server
- HubSpot: https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server ; https://developers.hubspot.com/changelog/remote-hubspot-mcp-server-is-now-generally-available
- ChatGPT apps auth: https://developers.openai.com/plugins/build/auth.md
- Claude connectors auth: https://claude.com/docs/connectors/building/authentication
- VS Code MCP: https://code.visualstudio.com/docs/copilot/customization/mcp-servers
- Security research: https://invariantlabs.ai/blog/mcp-github-vulnerability ; https://embracethered.com/blog/posts/2025/security-advisory-anthropic-slack-mcp-server-data-leakage ; https://forkast.news/clawsecure-discloses-critical-mcp-protocol-vulnerabilities-affecting-linear-notion-dropbox-dash/ (secondary)
- Second-group (aggregators, unverified): https://github.com/jaw9c/awesome-remote-mcp-servers ; https://github.com/atlassian/trello-mcp-server ; https://www.pulsemcp.com/servers/todoist ; https://supabase.com/blog/remote-mcp-server ; https://contextbolt.com/blog/business-apps-with-mcp-servers/
