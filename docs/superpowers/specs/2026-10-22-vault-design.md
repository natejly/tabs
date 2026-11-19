# Vault: secrets the Bot can use without seeing

Status: design, 2026-10-22, revised after builder check. Builds on the plugin hooks, `2026-10-21-apps-google-mcp-design.md` (Apps page, tool policy) and `packages/server/src/secrets.ts` (`seal`/`open`, AES-256-GCM, `secrets.key`, from `swarm/apps`; not yet in `build`).

Size: Large. About 2 to 3 weeks for one engineer, or 6 to 8 Sonnet tasks. (1) Plugin, store, routes, resolve/scrub and the three `loop.ts` edit points, ~600 LOC plus tests. (2) Approvals and protocol changes (`strength`, proof on the resolve body, nonce, strict gate), ~250 LOC. (3) Electron main/preload Touch ID IPC plus enroll, ~150 LOC. (4) Renderer Vault list, dialogs, request card and badges, ~500 LOC. (5) `vault_http` tool, ~100 LOC (the browser type-text tool and a fetch tool for `web_fetch` are dropped from v1; they would be 400+ LOC). About 30 server test cases.

## Why

Boathouse has a vault: "securely save to vault", service-account password managers, passkey-approved purchases. The owner wants the Bot to call an API or run an authenticated command without the value ever being in the model's context. Today the only options are pasting a password into chat (transcript, logs, model) or doing it by hand.

Success looks like this: the owner saves "GitHub token" once. Later the Bot writes `{{vault:github}}` into a `vault_http` header or a `box_shell` command, the owner taps Allow (or has marked it "use without asking"), the server swaps in the real value at the last moment, and nothing the model, the transcript, the logs or the renderer sees ever contains it.

## Goals

- A `vault` plugin: save, edit, delete secrets (name, value, allowed tools, allowed sites, note, use-without-asking).
- The Bot refers to a secret as `{{vault:name}}` in the input of an opted-in tool. The server substitutes at execution time, only for allowed tools and sites.
- Values stay out of: model context, transcript entries, tool results, audit log, outputs store, memory, renderer (masked).
- Using a secret needs approval, unless the owner marked it "use without asking".
- A stronger approval kind, **Touch ID**, for revealing a secret and for secrets of kind `card` or marked `touchid`.
- The Bot can ask to save a secret through an approval card where the owner types the value (the Bot never supplies it).
- Vault is a builtin app on the Apps page with add, edit, delete.
- Design only the seam for a read-only 1Password CLI (`op`) source.

## Non-goals (v1)

- 1Password or any other manager implementation (seam only).
- Browser login / type-text into a page, and secrets in `web_fetch` (it is an Anthropic server-side tool the server never executes; see Decisions). Logging in to a site through the browser is a follow-up once a client-side browser type-text tool exists.
- Passkeys/WebAuthn, TOTP generation, autofill into the owner's own browser, sharing between owners.
- Rotating secrets, expiry, version history.
- Touch ID off the Mac, multiple enrolled devices (a remote client cannot approve a Touch ID action; it is denied).
- Secrets for rooms (multi-agent threads) and substitution inside files the Bot writes to its box.

## Anti-goals

- A secret value in any model request, transcript row, audit row, log line, spilled output, memory, canvas/doc, SSE event or renderer state (apart from the owner's explicit, Touch ID-gated reveal).
- The Bot using a secret on a tool or site the owner did not allow. `{{vault:x}}` inside fetched content is just text; only the model's own tool input is substituted.
- A secret leaving through a tool that echoes its input (the echoed value is scrubbed from the result and errors).
- The owner having to think: one dialog to save, one tap to allow.

## Where things live

- Plugin `plugins/vault` (collection `vault_secrets`, routes, tools `vault_list`, `vault_request`, `vault_http`, guide).
- Core gets two seams in `loop.ts`'s `runTool`, at three edit points. Without the plugin enabled for the agent, `{{vault:...}}` is left as literal text.
  1. `ctx.vault?.resolve(input, {agentId, tool, turn, def})` after the tool's own gate (which includes tool policy: a `block` or `ask` policy on the tool applies before the vault is consulted), before `def.run`. Returns `{input: realInput, used: string[]}` or throws a normal tool error ("Secret 'x' is not allowed for box_shell"). `agentId` is the thread's owning agent id (`tAgentId`), not the speaking `Target.agent` (see Decisions).
  2. `ctx.vault?.scrub(text, used)` wraps: (a) the `def.run` output, **before** `ctx.outputs.put` spills it and before the cap; (b) the `tail()` closure that writes to `tx`; (c) the `catch` path (`errMsg(e)`) that flows into `finish()`.
- The original (placeholder) `input` is what `tx.add`, `audit.log` and the approval gate receive. The resolved input exists only as a local variable passed to `def.run`.
- Protocol/approvals: `AuthorizedBy` is **unchanged** (it is consumed by daemon `permission.ts` and wire messages). Touch ID is an orthogonal `strength` on the approval and on the audit row (see Touch ID).

## Data (server)

Collection `vault_secrets` (rows are JSON in the plugin's own collection; the sealed value is the only sensitive field):

```ts
interface VaultSecret {
  id: string                       // uid
  name: string                     // slug [a-z0-9_-]{1,40}, unique; what {{vault:name}} refers to
  kind: 'password' | 'api_key' | 'card' | 'other'
  sealed: string                   // seal(dataRoot, value), "v1:..."; never returned by any route
  hint: string                     // "••••3842": last 4 chars if length >= 12, else "" (computed at save)
  tools: string[]                  // tool names allowed to receive it; [] = none (parked)
  sites: string[]                  // hostnames (exact or "*.example.com"); [] = any site (tools without a site ignore this)
  note: string                     // <= 500 chars, shown to the Bot in vault_list
  useWithoutAsking: boolean        // default false; forced false when kind = 'card' or touchid
  touchid: boolean                 // default true for card, else false
  agents: string[]                 // agent ids allowed; [] = all agents that have the plugin
  source: 'local'                  // seam: later 'op'
  createdAt: number; updatedAt: number; lastUsedAt?: number
}
```

Limits: value <= 4 KB, 200 secrets, name unique. `source:'op'` rows would hold `ref` instead of `sealed` (later). `seal`/`open` take `dataRoot` and lazily create `secrets.key`, so tests must use a temp dir, never `':memory:'`.

## Routes (owner auth, behind `/api`)

- `GET /api/vault` rows without `sealed`: `{id,name,kind,hint,tools,sites,note,useWithoutAsking,touchid,agents,lastUsedAt}`.
- `POST /api/vault {name,kind,value,tools,sites,note,...}` creates. `value` required and write-only.
- `PATCH /api/vault/:id` edits any field; `value` present means replace; omitted keeps the old one.
- `DELETE /api/vault/:id`; audit `vault_delete`.
- `POST /api/vault/:id/reveal {proof}` returns `{value}` only with a valid Touch ID proof (a fresh nonce from `POST /api/vault/:id/reveal-challenge`). Audit `vault_reveal`. Renderer keeps it at most 10 s.
- `GET /api/vault/tools` lists tools that declare `ToolDef.vault` (read from the plugin registry, not the manifest DTO), with whether each takes a site, for the picker.
- `POST /api/vault/requests/:id` resolves a Bot-initiated save (below).
- `POST /api/vault/touchid/enroll {key}` once, loopback-only (a request via Tailscale/remote is rejected), key stored sealed. Re-enroll requires deleting the key from Settings (v1: not offered; delete the setting row by hand).
- Approvals keep their existing route: `POST /api/approvals/:id/resolve` with body `{resolution: 'allow-once'|'deny'|'always', proof?: string}`. See Touch ID.

## Agent tools

- `vault_list {}`: names, kind, hint, note, allowed tools/sites. Never values. Hot.
- `vault_request {name, kind, note, tools, sites}`: asks the owner to save a secret. Uses `ctx.approvals.gate` with `strict` (below) and title "Bot wants to save a secret". The card renders a masked input; the owner types the value in the desktop, which posts it to `/api/vault/requests/:id`. The tool result is only "Saved as {{vault:name}}" or "Owner declined". The value never passes through tool input, so it cannot be in the transcript.
- `vault_http {url, method?, headers?, body?}`: a small client-side HTTP tool, the one tool in v1 that can carry a secret to an API. `ToolDef.vault.site = (input) => new URL(input.url).hostname`. Uses `fetch` with `redirect:'manual'`; each hop's host is re-checked against the secret's `sites` and a hop to a non-allowed host aborts **before** any header or body is sent to it. Only http(s); no private/loopback hosts (same guard `web` uses, reuse it); response body capped at 64 KB; response is scrubbed like any output.
- `box_shell` (tools/box.ts) opts in with no site (secrets with a non-empty `sites` list cannot go to it). Host shell tools (`host.ts`) opt in only if the owner picks them in the picker; they are unchecked by default.
- No `vault_get`/`vault_reveal` tool exists. There is no path from a stored value to the model.

Guide text: "Use `{{vault:name}}` exactly where the secret goes, in `vault_http` headers/body or a `box_shell` command. You cannot read the value and should not ask the owner to type it in chat. If you need one that is not listed, call `vault_request`."

## Substitution

- Placeholder regex `\{\{vault:([a-z0-9_-]{1,40})\}\}`. Walk every string in `input` (depth <= 6), only for a tool whose `ToolDef.vault` is defined; for any other tool (including `web_fetch`, which never reaches `def.run`) the text is left literal.
- Allowed-check per placeholder, all must hold or the call fails before it runs (error names the secret, not the value):
  1. secret exists; `tAgentId` is in `agents` (or `agents` is empty);
  2. the call is not in a room (rooms are denied in v1);
  3. `tool` in `secret.tools`;
  4. if the tool has a site extractor and `secret.sites` is non-empty, the host matches; a tool without an extractor can only receive secrets with `sites: []`;
  5. taint: if `turn.tainted`, use always requires approval even for `useWithoutAsking`; cards and `touchid` secrets always require Touch ID.
- Subagents: a subagent spawned in a thread uses the thread's `tAgentId` for the allow-list check (it cannot reach another agent's secrets), and its uses always require approval (`useWithoutAsking` is ignored).
- Approval: unless `useWithoutAsking`, `ctx.approvals.gate({toolName:'vault_use', surface:'outbound', strict:true, strength, summary:'Use "GitHub token" on api.github.com', detail:'Tool: vault_http\nSites: ...\n(value is not shown)', input:{secret, tool, host}})` runs after the tool's own gate. The transcript card shows the placeholder because `entry.input` is the original input.
- `strict` is a new gate option: skip `decide(surface, mode)` entirely (ignores `always-allow`, `auto-review`, `blocked` per-surface modes) and always create a pending approval; `title` overrides `SURFACE_TITLES`. Gate callers elsewhere are unchanged.
- Unattended runs (routines, heartbeat) that hit a non-touchid vault use that is not `useWithoutAsking` behave like every other approval: wait `UNATTENDED_APPROVAL_TTL_MS`, then expire as denied. Touchid uses are denied immediately with "needs Touch ID".
- `used` names are written to audit as `vault_use {secret, tool, host, authorizedBy, strength}` (never the value). `lastUsedAt` updated.

## Scrubbing

`scrub(text, used)`: for each secret used in this call (not all, to stay cheap and bounded), replace every occurrence of the plain value, its URL-encoded and base64 forms with `{{vault:name}}` in: tool output (before spill and cap), `tail()` output, error messages. Values shorter than 6 chars are only scrubbed on exact-token boundaries. The audit `input` is the original placeholder input, so it needs no scrub. Documented ceiling: a site that re-encodes the value some other way can defeat it; the site allow-list and approval stay the primary controls.

`audit.ts` redacts by **key name** only. `SECRET_KEY` gains `sealed` (the existing `secret` does not match it). `value` is **not** added (too common a key; it would blank unrelated audit data); the vault plugin simply never puts a value in any audit field, and a test pins both.

## Touch ID (new approval strength)

Built in v1 as a minimal layer, single enrolled Mac device key, local only.

- Protocol: the approval entry body and the pending approval gain `strength?: 'normal' | 'touchid'` (default normal) and the server-only `nonce`. `ApprovalRec` in `approvals.ts` stores both. `Approvals.resolve(id, resolution, proof?)` takes the optional proof; `AuthorizedBy` is unchanged (an approved touchid approval is `authorizedBy:'approval'`; audit adds `strength:'touchid'`).
- Which actions: secret reveal, any use of a `card` secret, any use of a secret with `touchid:true`. These ignore always-allow, auto-review and `useWithoutAsking`. `resolution:'always'` is **rejected** for a touchid approval (400), so it can never be turned into a standing allow.
- Flow:
  1. Server creates the approval with `strength:'touchid'` and a random `nonce`.
  2. The desktop card's Allow calls IPC `touchid:prompt(reason)` in Electron main: `systemPreferences.promptTouchID("Boathouse: use <secret name>")`.
  3. On success main posts `POST /api/approvals/:id/resolve {resolution:'allow-once', proof}`, `proof = HMAC-SHA256(nonce, deviceKey)`. `deviceKey` is 32 random bytes main generated at first use (stored via `safeStorage`) and enrolled once through `POST /api/vault/touchid/enroll`. The server verifies the HMAC in constant time; a plain click without a valid proof does not satisfy a touchid approval. A proof is valid once per nonce.
  4. If `canPromptTouchID()` is false (no sensor, remote/Tailscale client, not enrolled), the card says "Touch ID needed. Open Boathouse on your Mac". v1 fails closed: it denies, never downgrades to a plain click.
- A per-secret `touchid` field is the only switch; there is no global off.
- Timeout: touchid approvals expire after 2 minutes.
- The proof is never logged; audit logs `strength:'touchid'` only.

## Desktop UI

- **Where it lives**: Vault is a builtin app on the Apps page. The Apps page (swarm/apps) lists tools with policy toggles only and has no per-plugin detail pane. This spec adds the one shared extension point, renderer-side only: `apps/views.ts` exports `const appViews: Record<string /*pluginId*/, React.ComponentType<{plugin: PluginDto}>>`; the Apps detail screen renders `appViews[plugin.id]` in place of the generic "What it can do" list when present, and keeps the tool/policy list below it. Vault is the first entry; the widgets, viewers and onboarding specs register their own views in the same map. No server or manifest change.
- **Vault view**:
  - Row: lock icon, name, kind chip, hint, allowed tools/sites chips, "Asks each time" / "Use without asking" / fingerprint badge, last used.
  - **Add secret** dialog: Name, Kind, Value (masked, show/hide, `autocomplete="off"`), Allowed tools (checkboxes from `/api/vault/tools`), Allowed sites (comma list; empty = any), Note, switches "Use without asking" (off) and "Require Touch ID" (on for card). Save clears the field and drops the value from React state immediately.
  - **Edit**: same dialog, Value shows "Unchanged" with Replace. **Delete**: in-app two-step confirm naming the secret and that tasks using it will fail.
  - **Reveal**: fingerprint button, Touch ID prompt, shows the value for 10 s then re-masks. Hidden when Touch ID is unavailable.
- **Chat**: `vault_request` renders a card with a masked value field and Save / Decline. `vault_use` approval cards show the secret name, tool and site, and the fingerprint badge when Touch ID is required (Allow runs the Touch ID prompt; "Always" is hidden).
- The renderer holds no values: `GET /api/vault` never contains them; the only value in the renderer is what the owner just typed (cleared on submit) or a 10 s reveal. Not in `localStorage`, not in the event stream, not in error reports (the add dialog `onError` strips fields).

## 1Password seam (design only)

`source: 'local' | 'op'`. A resolver `interface SecretSource { id: string; get(secret: VaultSecret): Promise<string> }`, with `local` = `open(dataRoot, sealed)`. A later `op` source runs `op read "<ref>"` on the daemon (read-only, service-account token stored sealed, `execFile` with no shell, 10 s timeout) and feeds the same substitution step, so allow-lists, approval, Touch ID and scrubbing apply unchanged. Gated by a `vault.sources.op.enabled` setting (default off). Not built in v1; only the interface and `source`/`ref` fields exist.

## Security summary

- Values encrypted at rest with `secrets.ts` (same 0600 key file as Google tokens). Decrypted only inside `resolve()` for the one call, never cached.
- Plaintext boundaries: the owner's typed value (renderer to server over the owner-authenticated route) and the outgoing tool request. Everything else sees `{{vault:name}}`.
- Prompt injection: placeholders in untrusted content do nothing; a tainted turn forces approval for every vault use and Touch ID for cards. `vault_request` allow-lists are shown on the card for the owner to confirm or edit; a Bot cannot widen its own access.
- Tool policy `block`/`ask` on a tool applies first; the vault never overrides it.
- Purge: deleting a secret removes the row; agent delete removes the id from `agents` lists. Backups of the data dir include `secrets.key` (noted in the Settings backup note).

## Tests (`node:test`, fakes only: no network, no real Touch ID, no OS side effects; secrets use a temp dir)

Server (`vault.test.ts`):
- seal round-trip via the plugin; `GET /api/vault` never contains `sealed` or the value (deep search of the JSON for plain, base64, urlencoded).
- resolve: substitutes in nested input; unknown name, disallowed tool, disallowed site, disallowed agent, room thread each fail with the right message and no run; subdomain wildcard; `vault_http` redirect to a non-allowed host aborts before sending (fake fetch); a tool without `ToolDef.vault` (and `web_fetch`) leaves the placeholder literal.
- `agentId` checked is `tAgentId`: a subagent cannot use another agent's secret; subagent use always asks.
- Tool policy `block` on the tool denies before the vault resolves.
- Approval: asks by default; `useWithoutAsking` skips; tainted turn asks even with `useWithoutAsking`; `strict` ignores always-allow and auto-review modes; unattended non-touchid waits the TTL then expires; unattended touchid denied immediately.
- Touch ID: missing/bad/replayed proof rejected; valid HMAC accepted once per nonce; `resolution:'always'` rejected for a touchid approval; card kind always touchid; reveal route requires a proof; enroll from a non-loopback request rejected.
- Scrub: output echoing the value (plain, urlencoded, base64) is replaced on the output, the `tail` closure, the spill path and the error path (fake tool that echoes input and one that throws with the value); then grep the DB and `audit.jsonl` for zero hits.
- Audit pins: `sealed` key is redacted; `value` key is not newly redacted; vault audit rows contain no value.
- Placeholder in a tool *result* or fetched page is not substituted.
- `vault_request`: value never in tool input/entries; decline path; name collision.
- `vault_list` has no value. No tool named `vault_get` exists (guard test).
- Plugin disabled for the agent: placeholders stay literal.
- Limits (4 KB value, 200 secrets, name slug).

Desktop (`vitest`/renderer tests where they exist, otherwise `logic.ts` unit tests):
- Add dialog clears the value on submit and on unmount; reveal re-masks after 10 s (fake timers); `touchid:prompt` wrapper with a fake `systemPreferences` (available / unavailable / cancelled / ok); unavailable gives the fail-closed message; touchid card hides "Always"; `appViews` renders the Vault view for the vault plugin and the generic list for others.

Manual / screenshot checklist (real Mac):
- [ ] Apps > Vault empty state; add an API token for `api.github.com`; screenshot the list showing only the hint.
- [ ] Ask the Bot to call the GitHub API with `vault_http`: card shows the placeholder and secret name, not the value; Allow; the call succeeds; the transcript shows the placeholder.
- [ ] Same with "use without asking": no prompt; with a tainted turn: prompt appears.
- [ ] Redirect test: a URL that redirects to a non-allowed host aborts.
- [ ] Card secret: Touch ID sheet appears; cancel denies; success allows; no "Always" button.
- [ ] Reveal: Touch ID, 10 s, re-masked.
- [ ] `grep` the data dir (`sqlite3 .. .dump`, `audit.jsonl`, server stdout) for the test value: zero hits.
- [ ] Bot `vault_request`: masked-field card, value never shown in chat afterward.
- [ ] Remote (Tailscale) client: touchid actions say so and deny; normal approvals work.

## Decisions from the builder check

1. **Which tools receive secrets in v1.** `box_shell` (and host shell tools only if the owner picks them) plus one new small client-side `vault_http` tool in the plugin. `web_fetch` is an Anthropic server tool, never executed by the server, so it is excluded and the spec no longer claims substitution or redirect checks for it. The browser type-text tool does not exist and is dropped from v1 (browser login is a follow-up). The redirect re-check lives in `vault_http`.
2. **Touch ID now?** Yes, minimal: single enrolled Mac key, local only, remote/Tailscale clients denied. The resolve route is the real `POST /api/approvals/:id/resolve` with `{resolution, proof?}`; `resolution:'always'` is rejected for touchid approvals; `strength` and `nonce` are added to the approval record and entry body.
3. **Where the Vault lives.** swarm/apps has no per-plugin detail pane. Add one renderer-only registry `appViews` (pluginId to component) shared with the widgets/viewers/onboarding specs. No server or manifest change.
4. **Subagents and rooms.** Allow-list is checked against the thread's owning agent id `tAgentId`, never `Target.agent`. Subagents inherit that id and always need approval. Rooms are denied in v1.
5. **Unattended non-touchid uses.** Follow the existing gate: wait `UNATTENDED_APPROVAL_TTL_MS`, then expire as denied. Only touchid is denied immediately.
6. **Gate surface.** No new `Surface`. `gate()` gains a `strict` option (skips `decide(surface, mode)`, so always-allow, auto-review and blocked-surface modes cannot bypass it) and a `title` override. The tool's own gate and tool policy still apply first.
7. **Contradiction: `AuthorizedBy` += `'touchid'`.** Dropped; `AuthorizedBy` is shared with `daemon/permission.ts` and the wire messages. Touch ID is `strength` on the approval and audit row instead.
8. **Contradiction: "two small seams".** Corrected to two seams at three `loop.ts` edit points: scrub on output (before `outputs.put` spill and cap), on `tail()`, and on the `catch`/`errMsg` path; resolve before `def.run`.
9. **Contradiction: audit pattern `value|sealed`.** Only `sealed` is added (the key is not matched by `secret`); `value` is not added because it would redact unrelated data. Audit redacts by key only, so the vault never writes a value to audit, and the original placeholder input is what gets logged.
10. **Contradiction: `secrets.ts`.** It exists only on `swarm/apps`; the vault builds after that merges (or cherry-picks it). Tests use a temp data dir because `seal`/`open` create `secrets.key` under `dataRoot`.
11. **Contradiction: `ToolDef.vault` and the picker.** There is no per-tool capability in the manifest DTO, so `/api/vault/tools` reads `ToolDef.vault` from the plugin registry. Tool policy `block`/`ask` applies before resolve.
12. **Contradiction: resolve route and body.** Fixed to `POST /api/approvals/:id/resolve` with `{resolution, proof?}` (was `POST /api/approvals/:id {decision, touchid}`).

## Decided by Claude (owner may override)

- Placeholder syntax `{{vault:name}}` (as asked).
- A new secret asks each time and is allowed on no tools until the owner picks (safe default).
- Card secrets can never be use-without-asking and always need Touch ID.
- Scrubbing is limited to secrets used in the call (plain/urlencoded/base64).
- Touch ID proof is an HMAC with an enrolled per-Mac key, because a client-side "approved" flag could be forged by anything holding the owner token.
- Tool opt-in via `ToolDef.vault` rather than substituting everywhere.
- No Bot-readable reveal at all, even with approval.
- Vault is its own built-in app in Apps (not Settings).
- The rulings 1 to 6 above.

## Depends on

- `swarm/apps`: Apps page, plugin catalog, tool policy, `secrets.ts` (`seal`/`open`).
- Approvals: `strength`/`nonce`/`proof` and the `strict`/`title` gate options (this spec adds them; one owner for `approvals.ts`, `http.ts` and protocol to avoid conflicts).
- Desktop main/preload for `touchid:prompt` and `touchid:enroll` IPC.
- The `box` tools (`tools/box.ts`) and, optionally, host tools for the `ToolDef.vault` opt-in; the web plugin's private-host guard is reused by `vault_http`.
- The `appViews` registry, shared with the widgets, viewers and onboarding specs.

## Left to the builder

- Exact visual design of the Vault list and dialogs (reuse existing tokens/components).
- The scrub implementation for streaming `tail` output.
- Whether the proof nonce lives in the approvals table or memory (memory is fine; pending approvals die on restart).
- Error copy for denied substitutions.
- Where in the loop the taint flag (`turn.tainted`) is read from, reusing the existing P5 taint tracking.
