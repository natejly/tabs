# INT-3a: the catalog plugin (schema, data, GET /api/integrations, Recommended removal, comment fixes)

Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/intg-3a, branch feat/int-3a-catalog. It is stacked on origin/feat/int-2-tool-risk (44c47b35b, INT-2 round 2), which stacks on origin/feat/int-1-registry-hooks. Neither is in build yet (INT-2 is not an ancestor of origin/build bf76608f6). Merge origin/feat/int-2-tool-risk again before review if it moved, and origin/build once INT-1 and INT-2 land. Dependencies installed (heavy.sh, 12 s); tree clean; no product code changed in this step.

Design: audit-1219/design/integrations.md section 1 (catalog) and "INT-3" (3a bullets); check notes in design/integrations-1220/3-check.md (issue 1 split 3a/3b). Decisions: DECISIONS.md D1, D2, D4, D10, D13, D14. Handoff note: audit-1219/handoff/INT-3a.md.

## Scope (3a only)
New plugin `plugins/integrations/` next to the INT-2 test kit (`testkit.ts` stays; it already lives there with no `index.ts`):
1. `schema.ts`: zod schema for one catalog entry plus `loadCatalog(raw)` that validates each entry on its own, drops a bad one with a logged reason, keeps the rest, and rejects duplicate ids.
2. `catalog.json`: the release 1 data (below).
3. `index.ts`: a hidden manifest (like `recommended`) with `GET /api/integrations`: the catalog merged with state. No tool, no connect step, no placeholder (those are 3b).
4. Protocol types for the response (additive, `packages/protocol/src/index.ts`).
5. Recommended: remove the MCP rows the catalog replaces; `hasMcp()` also matches by integration id.
6. Fix two stale comments.
Not in 3a: `connectRemote`, placeholders, `McpServer.integration`, adoption, `freeId`, `AppRow.integration`, any UI (3b, INT-5a). `classify` already takes a catalog `table` and `trustHints`; feeding a catalog entry's table into `classOf` needs `McpServer.integration`, so it is 3b. 3a only exports a pure `tableOf(entry)` that maps the entry's `tools` to a `ClassTable`.

## Findings (checked against the worktree at 44c47b35b)

| id | status | file:line | fix plan |
|---|---|---|---|
| INT-3-1: no entry carries OAuth, scopes, risky tools or account hints; Recommended asks for pasted keys or a local package | confirmed | plugins/recommended/catalog.ts:31 (Linear: "Paste a Linear API key"), :34 (Notion: local `@notionhq/notion-mcp-server`, `NOTION_TOKEN`), :35 (Sentry: local package, `SENTRY_ACCESS_TOKEN`); the stale header comment is :10-12 ("the add dialog supports a bearer token only (no MCP OAuth)"); there is no `plugins/integrations/index.ts` or schema (only testkit files) | New schema and `catalog.json` (below); remove those three rows from `CATALOG`. |
| INT-3-2: the Atlassian entry uses an SSE URL the client cannot speak | confirmed | catalog.ts:33 (`https://mcp.atlassian.com/v1/sse`); `StreamableHTTPClientTransport` is the only remote transport in plugins/mcp/servers.ts | Remove the row from Recommended. Atlassian becomes a `needs` stub with no `server` in the catalog (D14: listed with its blocker, not offered). |
| INT-3-3: the add flow lives in one route handler, not callable from another plugin | confirmed, but 3b | plugins/mcp/index.ts:117 (`connect`) | Not changed in 3a. |
| INT-3-4: comment says connect is open to every principal; it is owner-gated | confirmed | plugins/mcp/index.ts:118 says "open to every principal (paired devices too)"; the generic route is `POST /api/apps/:id/connect`, which calls `denyNonOwner` first (apps.ts:107-108) and then `m.connect` | Rewrite the comment: the route is owner-only (apps.ts); this handler also refuses local-command fields as defence in depth. No logic change. (The design cites index.ts:104; the line moved to :118 after INT-2.) |
| INT-3-5: not-connected apps cannot be suggested because no plugin exists for them | confirmed, but 3b | `suggestable`/`connectPrompt` need a registered manifest per placeholder | 3b registers placeholders. In 3a the catalog is data only. |
| INT-3-6 (design 3a bullet): stale comment catalog.ts:10 | confirmed | catalog.ts:10-12 | Replace with: remote servers that sign in with OAuth are offered from `plugins/integrations/catalog.json`; this list keeps the apps, Settings pages, token servers (GitHub) and the no-sign-in servers still offered here. |
| INT-3-7 (design 3a bullet): `hasMcp` matches only by URL or package | confirmed | recommended/resolve.ts:32-38 | Add `id?: string` to the stored shape: a stored server whose `integration?.id` equals the catalog id of the row counts as connected, else URL or package as today. In 3a the stored record has no `integration` yet (3b), so the id branch is covered by a unit test on a plain object and by a type-level optional field; old records keep matching by URL. A row's integration id is `r.integration ?? ` the row id minus `mcp-` (see decision 4). |
| INT-3-8 (checked, no finding): the redundant Recommended rows Context7 and DeepWiki | refuted as a removal | catalog.ts:35-36 | They need no sign-in and the Add dialog prefilled with their URL connects today. Removing them in 3a would leave no way to add them until INT-5a ships a card. They stay in Recommended (decision 3) and are also catalog data; `hasMcp` already hides them once connected. INT-5a removes the rows when its card exists. |

## Release 1 data (`catalog.json`)
Every entry is `status: 'unverified'` until the owner's manual QA (D13); `trustReadOnlyHints: false` and the tool tables are empty for every entry (nobody here may read a vendor server's real tool list, so no tool name is guessed; unlisted tools are classed by verb and annotations, unknown is a write that asks).

| id | server | auth | notes |
|---|---|---|---|
| notion | `https://mcp.notion.com/mcp` | oauth, `dcr` (CIMD later, D2) | category work |
| linear | `https://mcp.linear.app/mcp`; variants `full` (that URL) and `readonly` (`https://mcp.linear.app/mcp/readonly`) | oauth, `dcr` | category work; the "Access" select is INT-5a's |
| sentry | `https://mcp.sentry.dev/mcp` | oauth, `dcr` | category dev; evidence thin, the vendor page must be checked at QA or the entry dropped |
| airtable | `https://mcp.airtable.com/mcp` | oauth, `dcr` | category data; same rule |
| context7 | `https://mcp.context7.com/mcp` | none | category dev |
| deepwiki | `https://mcp.deepwiki.com/mcp` | none | category dev |
| slack | `https://mcp.slack.com/mcp` | oauth, `client: 'byo'` | `needs: 'vendor-app'` (D1): not one-click; the guided bring-your-own-app card is INT-4/5 |
| stubs, no `server`: atlassian, figma, microsoft-365, asana, hubspot | none | none | `needs` plus a one-sentence `blocker` from design 1.4 (D14); never offered |

Second-wave names (Supabase, Vercel, Todoist, Trello) are not added: the evidence is search-only.

## Schema rules (`schema.ts`, strict zod; each rejected by a test)
- `id` slug `^[a-z0-9][a-z0-9-]{1,31}$`, unique; also must not equal an existing built-in plugin id (checked in `index.ts` against `ctx.plugins`, logged and dropped).
- `server.url` and every variant URL: https only, no credentials, no query or fragment, no port other than 443, host a DNS name or public IP literal: reject `localhost`, `*.local`, `*.internal`, `*.localhost`, and any IP literal that `isBlockedIp` (plugins/web/tools.ts:24) blocks. The load-time check is textual (no DNS at boot); the resolving check `assertPublicHost` (servers.ts:155) is applied at connect time by 3b, recorded there as blocking.
- `auth.kind: 'none'` has no `client`, `scopes` or `redirectPorts`; `oauth` needs `client`. `client` is `'dcr' | 'cimd' | 'byo' | { public: string }` (the public id is a bounded plain id string, no secret).
- Unknown keys rejected (`.strict()`), so a `clientSecret`, `token`, `apiKey` or `password` field cannot ride along. A second pass rejects any string value that looks like a credential (known key prefixes such as `sk_`, `xox`, `ghp_`, JWT shape, `Bearer `, or a 32+ character unbroken mixed-case token), since the schema cannot see a secret inside a free-text field.
- `tools.risky` keys are plain tool names (`^[A-Za-z0-9_.:-]{1,80}$`); classes are `send | post | delete | invite | share | pay` only (`write` is the default and is rejected as unknown, so is anything else). `post` maps to send; `invite`, `share`, `pay` map to delete (the INT-2 table accepts only send and delete). `tools.reads` plain names; `trustReadOnlyHints` boolean, default false.
- `status` is `verified | unverified`; `needs` is `vendor-app | vendor-listing | tenant-admin | preview` (the design lists only `vendor-app`; the extra values carry the D14 blockers). A `needs` entry may omit `server`/`auth`; an entry without `needs` must have both.
- `homepage` and `docs` https. `icon` an existing glyph name, checked against the desktop icon set only by a test that reads the icon registry file (no UI change). Lengths capped (name 40, description 160, blocker 200).

## `GET /api/integrations` (`index.ts`)
- Registered by a hidden manifest `integrations` (id, no tools, `hidden: true`, `suggestable: false`, `defaultEnabled: false`, `collections: []`), added to `plugins/builtin.ts` (one import and one array entry; core file edit is only that line, the same as every plugin). Decision: the data file is read through a JSON import so the bundler inlines it; a bad file is a logged `console.warn`-style plugin-health note, not a boot failure.
- Response `{ items: IntegrationItem[] }`, order = file order. Item (summary, every principal): `id, name, description, category, icon, homepage, status, needs?, blocker?, state`. `state` is `'available' | 'connected' | 'needs'`: `needs` when the entry has `needs`; `connected` when a stored MCP server matches (normalized URL, lowercase host, no trailing slash, equal to the entry's URL or a variant URL; the `integration.id` branch arrives in 3b); otherwise `available`.
- Owner-only details (owner principal gets them added, a paired device does not; decision: a device may see which services exist, but the endpoints and scopes belong to the owner): `server: { host, variants? }`, `auth: { kind, client kind, scopes }`, `tools: { riskyCount, readsCount }`, `docs`. The URL is returned as host plus path only, never with a query (the schema forbids one anyway). The route is a GET and mutates nothing, so it needs no routeclass row; the principal check uses the same helper the other routes use (read the principal, no `denyNonOwner`, which would 403 the whole route).
- No tokens, client secrets, ticket ids or stored server ids appear: the matching reads `servers(ctx).list()` but returns only the boolean state. A test fetches the JSON as owner with a stored server holding an `oauth` record and a sealed token and asserts none of the sealed values, no `?`, and no `clientSecret` key appear anywhere in the body.

## Recommended removal and `hasMcp`
- Remove `mcp-linear`, `mcp-atlassian`, `mcp-notion`, `mcp-sentry` from `CATALOG` (D4: only suggestions an OAuth entry replaces or that cannot work are removed; stored servers and tokens are untouched). Keep `google`, `claude-plan`, `chatgpt`, `imessage`, `vault`, `mcp-github` (D4: pasted token stays), `mcp-context7`, `mcp-deepwiki`.
- Owners who added the local Notion or Sentry package by hand keep working: the stored servers are not touched; those rows simply stop being suggested.
- `hasMcp` gains the integration-id match described in INT-3-7. `recommended/index.ts` passes `integration` from the stored record once 3b adds the field (a structural optional read, so 3a compiles without it).

## Decisions (recorded)
1. A dedicated plugin dir with a hidden manifest, not the Recommended plugin: matches the design, keeps the Recommended list small, and lets INT-3b/5a grow it.
2. Schema validates entry by entry and drops the bad one: a single typo in a vendor entry cannot hide the others (design 1.1); duplicates keep the first and drop later ones.
3. Context7 and DeepWiki stay in Recommended (finding INT-3-8) and are catalog data too; one id rule: Recommended ids are `mcp-<catalog id>`, and `hasMcp` strips `mcp-` to compare.
4. Tool tables are empty for release 1 and `trustReadOnlyHints` is false for all: real tool names are unverified, and INT-2's rule (unknown is write) is the safe default. The first flags come after the manual QA.
5. `needs` stubs for Atlassian, Figma, Microsoft 365, Asana, HubSpot carry a one-line blocker and no endpoint, so nothing in the catalog can ever be connected to them.
6. No new owner call: DECISIONS.md D1, D2, D4, D10, D13, D14 answer everything.

## Tests planned (all `node:test`, no network; `tsx --test --test-timeout=120000`)
- `plugins/integrations/schema.test.ts` (pure): the bundled `catalog.json` loads with zero drops and the exact id list; rejected one by one: `http://` URL, URL with credentials, with a query, with a non-443 port, host `localhost`, `10.0.0.5`, `[::1]`, `foo.local`, `foo.internal`; duplicate id; unknown risky class (`write`, `foo`); unknown key (`clientSecret`, `token`); a secret-looking value in `description` and in `client.public`; `oauth` without `client`; `none` with a `client`; an entry without `needs` and without `server`; a `needs` stub without `server` passes; a bad entry is dropped and the rest load, and the drop reason is returned; `post` maps to send and `invite`/`share`/`pay` to delete in `tableOf`; every shipped entry has `trustReadOnlyHints` false and `status` unverified; no shipped URL differs from the design table.
- `plugins/integrations/index.test.ts` (makeCtx): owner GET returns every entry with details; device principal gets the summary without `server`, `auth` or `docs`; `connected` flips for a stored server whose URL differs only in case, trailing slash or default port; a stored server with another URL leaves `available`; stubs are `needs`; the body has no `?`, no token, no client secret, no stored server id for a server with a sealed `oauth` record; a catalog id equal to a built-in plugin id is dropped.
- `plugins/recommended/resolve.test.ts` (extend): Recommended no longer lists Notion, Linear, Sentry or Atlassian rows (assert on `CATALOG` ids; the existing "local programs unavailable" test used `mcp-notion`, so it moves to a synthetic local row in the test file); `hasMcp` id match with and without a URL; old record (no id) still matches by URL and package.
- Existing suites that must stay green: `recommended/resolve.test.ts`, `mcprisk.test.ts`, `mcphooks.test.ts`, `contract.test.ts` and `coreimports.test.ts` (the new plugin must not import core internals beyond the allowed list), `routeclass.test.ts`, the plugin-import-closure test (known baseline failure, compare to baseline only).
- Failure proofs (after the commit): `git checkout <parent> -- plugins/recommended/catalog.ts plugins/recommended/resolve.ts` fails the Recommended and `hasMcp` tests; the schema and index tests cannot exist without the new files (new files, no parent to check out), which is recorded as such.

## Commands (Node 22.23.5, heavy.sh, run from the worktree)
- Targeted: `export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH" && cd /Users/natejly/Desktop/personal-agent/wt.noindex/intg-3a/packages/server && HEAVY_SLOTS=3 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh pnpm exec tsx --test --test-timeout=120000 src/plugins/integrations/*.test.ts src/plugins/recommended/*.test.ts src/plugins/mcp/classify.test.ts src/mcprisk.test.ts src/mcphooks.test.ts > $TMPDIR/int3a.log 2>&1` (check the real paths of the two mcp test files with a file listing; they are under `src/` or `src/plugins/mcp/`).
- Typecheck: `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json` and the same for `packages/protocol`.
- Final: `pnpm test:scoped --no-e2e` from the worktree root. The baseline for the stack is 7 known server failures (browsermcp wiring x2, import closure (e), slots provider x3, v3 plugins catalog); anything beyond them is the package's.

## Risks
- Recommended offers fewer rows until INT-5a gives the catalog a card: an owner who has not connected Notion, Linear or Sentry loses the pasted-token suggestion for them. Accepted by the design (D4), and the Add a custom server dialog still works. State it in the PR body.
- The JSON import must bundle: the server is built by the desktop packaging scripts, not run here (`pnpm package` is owner-only). A static `import catalog from './catalog.json'` is inlined by esbuild and by tsx; the review should check that no packaging allowlist lists plugin files by extension.
- `coreimports.test.ts` and the import-closure test may list the new plugin dir: add `plugins/integrations/index.ts` only if a test demands it, with the baseline comparison from INT-2's notes. `testkit.ts` is imported by tests only, never by `index.ts`.
- The credential-shape scan must not reject real URLs or ids: its false-positive list (the six shipped entries, a git sha, a UUID) is part of the schema test.
- `integrations` as a plugin id collides with nothing today (checked: no `integrations` id in builtin.ts); a runtime package could claim it, so the registry's duplicate-id handling applies as for any plugin.
- INT-3b and INT-5a edit `index.ts` and `catalog.json` after this; keep `schema.ts` exports stable (`Entry`, `loadCatalog`, `tableOf`, `normUrl`) because 3b adopts by `normUrl`.

## Blocking in review
A vendor name in a core file (registry.ts, apps.ts, types.ts, loop.ts; the one-line `builtin.ts` import is the only core edit); a secret or client secret anywhere in catalog.json; a catalog URL that skips the public-host text rule; a token, URL query or client secret in any `GET /api/integrations` response; a paired device receiving owner-only details; an entry that can name a host other than its own `server.url`; a change to the generic Add dialog or `connect` behaviour; `trustReadOnlyHints: true` on any entry; a deleted stored server or token.

## Owner calls
None. D13 (manual QA with throwaway workspaces, the owner signs in) is the only gate, and it is later: it flips `status` to `verified` and may set `trustReadOnlyHints`.

## Files touched (planned)
- New: plugins/integrations/schema.ts, catalog.json, index.ts, schema.test.ts, index.test.ts.
- Edited: plugins/builtin.ts (import and array entry), plugins/recommended/catalog.ts (four rows, header comment), plugins/recommended/resolve.ts (+ resolve.test.ts), plugins/recommended/index.ts (pass the optional id), plugins/mcp/index.ts (comment only), packages/protocol/src/index.ts (`IntegrationItem`, `IntegrationsResponse`, additive).
- PR body goes to audit-1219/prs/INT-3a.md at the build step.

## Round 1 (fix agent, 8c4e2c799, feat/int-3a-catalog)
No review; the spec scope was built. origin/build was not merged: INT-1 and INT-2 are not in build yet, so the branch stays stacked on origin/feat/int-2-tool-risk (44c47b35b, unmoved).

Changed (packages/server/src/plugins unless noted):
- integrations/schema.ts (new): strict zod `Entry`, `loadCatalog`, `tableOf`, `normUrl`, `urlsOf`, `secretReason`, `publicHttpsReason`. Variants must share the entry's host (blocking rule: no entry names another host); `needs` entries must state a blocker; `server` requires `auth`.
- integrations/catalog.json (new): Notion, Linear (full and readonly variants), Sentry, Airtable (oauth dcr); Context7, DeepWiki (none); Slack (byo, needs vendor-app, keeps its server URL); stubs atlassian (preview), figma, asana (vendor-listing), microsoft-365 (tenant-admin), hubspot (vendor-app), no server. All unverified, empty tool tables.
- integrations/index.ts (new): hidden manifest, `GET /api/integrations`; owner gets `server` (host and path only), `auth` (client kind, never a public id), `tools` counts, `docs`.
- builtin.ts: import and array entry. protocol/src/index.ts: IntegrationItem, IntegrationsResponse.
- recommended/catalog.ts: four rows removed, header rewritten. recommended/resolve.ts: `hasMcp` id match (row id minus `mcp-`). recommended/index.ts unchanged: it already passes the stored records, which gain `integration` in 3b. mcp/index.ts: comment only.

Tests (node:test): integrations/schema.test.ts (18), integrations/index.test.ts (8), recommended/resolve.test.ts (+2, one moved to a synthetic local row). 36 pass in those three files.
Failure proof: after commit, `git checkout 44c47b35b -- recommended/catalog.ts recommended/resolve.ts` fails resolve.test.ts "hasMcp also matches ... integration id" and "Recommended no longer lists ..." (log $TMPDIR/int3a-proof.log); restored with checkout HEAD, tree clean. Schema and index tests are new files with no parent.

Decisions: icons are from the desktop icon set (checked by a test reading icons.tsx); categories enum work, dev, data, comms, design, other; a paired device gets summary fields only; no change needed to recommended/index.ts; the `integrations` plugin id is guarded by the built-in id check.

Left: the plugin has no routeclass row (GET only). Known baseline failures only (see handoff). Real tool names and `trustReadOnlyHints` wait for the owner's manual QA (D13).

## Round 2 (head 89e9a77c9, review INT-3a-1)
Fixed (integrations/schema.ts, index.ts, schema.test.ts, index.test.ts):
- Blocking: `publicHttpsReason` strips one trailing dot from the host before the checks, rejects an empty label (`a..b`), and now also rejects `.lan` and `.home.arpa`. Tests: `metadata.google.internal.`, `foo.localhost.`, `foo.local.`, `nas.lan`, `x.home.arpa`, `a..example.com` added to the URL test.
- Minor: `TOOL_NAME` rejects `__proto__` (risky key and reads entry); tests added.
- Minor: route uses `appOwner`, so the `tabs` CLI token gets the summary only; test "the tabs CLI token gets the summary only".
Proof: after commit, `git checkout 8c4e2c799 -- schema.ts index.ts` fails 3 tests (CLI token, URL rules, risky classes), 25 pass (log $TMPDIR/r2-proof.log); restored with checkout HEAD, tree clean.
Not changed: Slack `needs` beats `connected` (fine for 3a); secret scan heuristic stays.
