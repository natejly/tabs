# Plugins

Anything that is not the chat loop is a plugin. A plugin is a `PluginManifest` object plus, optionally, a desktop module and an iOS card. The kernel (loop, gate, approvals, settings, transcript) stays outside plugins and only asks them for data and hooks. Design intent: `docs/research/plugin-architecture-refactor-1102.md` §3-4. Where it and the code differ, the code wins and this file follows the code.

## 1. Where things live

| Part | Path | Notes |
|---|---|---|
| Server | `packages/server/src/plugins/<id>/index.ts` | Default export is a `PluginManifest`. Add it to `BUILTIN` in `plugins/builtin.ts` (the only registration step). |
| Types | `packages/server/src/plugins/types.ts` (`PluginManifest`), `packages/protocol/src/plugin.ts` (`Capability`, `SettingsSchema`, `CardModel`, `CardAction`, `CardSpec`), `PluginManifestDto` in `packages/protocol/src/index.ts` | The manifest extends the DTO (the part clients see). |
| Desktop | `packages/desktop/src/renderer/src/plugins/<id>/` | One folder per plugin, all optional, found by `import.meta.glob`, so no central edit (see below). |
| iOS | `ios/TabsKit/Sources/TabsKit/WidgetCards.swift`, `ios/Tabs/Views/Chat/EntryRow.swift` | Generic card from the server's `card`, or a bespoke SwiftUI view. |

Runtime plugins (`mcp:<id>`, `pkg:<id>`) are not in `BUILTIN`; they call `ctx.plugins.register(manifest)` (`plugins/registry.ts`) and go through `checkSafety` too. `collections`, `schema`, `routes`, `publicRoutes`, `upgrades` are boot-time only, so runtime plugins cannot use them. The MCP bridge is the `mcp` plugin (`plugins/mcp/`); read it for MCP behavior rather than this file.

Desktop folder layout (each file optional):

- `index.ts`: `PluginModule` (`plugins/registry.ts`): `decisionWidgets`, `toolIcons`, `desktop` (a `DesktopPlugin` for `lib/pluginHost.ts`: screens, settings sections, More entry, main-process `ipc`/`shortcuts`/`windows`). Pure data, no React.
- `widgets.ts(x)`: `renderers` by widget type, optional `reviews` (`widgets/registry.ts`).
- `settings.tsx`: exports `settingsPages` keyed by Settings page id (`pages/Settings.tsx`).
- `surfaces.tsx`: panels mounted by `components/PluginSurfaces.tsx` (`<PluginPanels slot=...>`). Slots in use include `shell`, `rail-avatar`, `chat-dock` (above a Bot chat's message box: the plan, then `plugins/workers`' "Waiting on ..." row), `chat-foot` (the last line of a read-only Bot chat, which has no message box), `overlay` (fixed-position global UI; `plugins/library` mounts the Library upload tray there) and `new-bot` (under the first question of New Bot). A desktop-only plugin with no server row (avatar, library) mounts by default. The `rail-nav` slot is retired: the rail foot is exactly New Bot, Library and Settings, nothing is drawn there. Use `shell` for a global host, or a Settings page. The `chat-status` slot is retired too: use `chat-dock`. Registering a retired slot logs a Dev mode console warning naming the plugin.
- `botmenu.ts`: exports `botMenu(agent)`, rows for the right-click menu of a Bot in the rail (`lib/botMenu.ts`).
- `app.tsx`: the plugin's app view (`components/apps/views.ts`).
- `rows.tsx`: `entryRows` for transcript entries (`plugins/rows.ts`).

Server plugins, enabled state: `settings.disabledPlugins` (a safety key) and each Bot's `plugins` list. `core` cannot be turned off.

## 2. Manifest fields

Required: `id`, `name`, `icon`, `version`, `description` (<= 100 chars), `tools: ToolDef[]`, `hot: string[]`, `outbound: string[]`, `defaultEnabled`. Everything else is optional.

| Field | Meaning |
|---|---|
| `capabilities` | What the scoped ctx may touch: `net`, `net:google`, `host_shell`, `box`, `fs:files`, `fs:dataRoot`, `credentials`, `vault:resolve`, `gate`, `db:own`, `inbox`, `triggers`, `threads`, `loop:runTurn`, `settings:own`. Never a safety capability. Only `host_shell`, `vault:resolve` and `gate` are enforced today (section 4); the rest are declarative. |
| `risk.outbound` / `risk.untrusted` | Extra outbound / taint-causing tool names, unioned with `outbound` / `untrusted` (`outboundOf`, `untrustedOf`). |
| `risk.untrustedFrom` | Tool -> `(output) => source \| undefined`. A returned source taints the turn. Cannot clear taint. |
| `risk.destructive` | Extra destructive tool names. |
| `risk.floors` | Tool -> extra Skip floors (`SkipFloor[]`); the kernel floor wins. |
| `risk.surface` | Typed only; the kernel keeps reading `ToolDef.surface`. |
| `tools`, `serverTools`, `forProvider` | Tool defs; Anthropic server tools; per-provider swap. `ToolDef.skipApproval` is restricted (section 7). |
| `untrusted` | Tool names whose results taint the turn. |
| `settings` | `SettingsSchema` (section 5). |
| `cards` | `Record<widgetType, CardSpec>` (section 6). |
| `widgets` | `Record<type, WidgetType>`: `parse(data)` plus `actions` (`tool` / `toInput` / `run` / `done` / `confirm`). Actions run through the plugin's tools, so policy and audit apply. |
| `collections`, `schema` | Coll tables / raw `CREATE TABLE IF NOT EXISTS` the plugin owns. A table claimed twice (or clashing with the core) fails boot. |
| `routes`, `publicRoutes`, `upgrades`, `principal` | Owner-authenticated Hono routes; pre-auth routes that authenticate themselves; websocket upgrades; non-owner bearer resolution (paired devices). |
| `jobs` | `{ id, every, run(ctx, signal) }[]`, run by the kernel (`plugins/jobs.ts`). Needs `halt`. |
| `halt` / `haltAgent` | Stop all / per-Bot Stop (section 3). |
| `threads` | `ThreadDriver`: `owns`, `send`, `interrupt`, optional `interruptAll`. Needs `halt`. |
| `migrate`, `start`, `booted` | Boot hooks (section 3). `start` returns its stop function and needs `halt`. |
| `enable`, `disable` | Typed, but nothing calls them yet (comment in `types.ts`). |
| `turnRoute` | Per owner message: `{ turnModel?, preface?, note? }`. First defined of each wins across plugins; asked of every registered plugin, enabled or not (`loop.ts` around L432). |
| `context`, `ambient`, `contextOrder`, `contextInfo`, `contextSources`, `guide` | System-prompt blocks and context-panel metadata. `guide` is persona text added only when the turn has one of the plugin's tools. |
| `index`, `library`, `search`, `viewing`, `parseViewing`, `notes`, `wakeNotes`, `injected`, `opened` | Context index, Library, command palette, "owner has X open" note, message-head notes (`notes` on the owner's turns, `wakeNotes` on a turn that starts because background work ended or stalled, both read as the turn begins), turn-manifest metadata. |
| `stepBoundary` | `(ctx, t, { round, signal, since }) => { notes?: string[] } \| void`. Called after each tool round of an owner-visible turn (not subagents, not quiet runs), before the results go back to the model: the call may wait (hold the run; Stop aborts `signal`, which ends the wait) and returns `notes` that ride in the same user message as the tool results. It runs before the owner's steered messages are read. Never mid-tool-call. `steerplan` uses it to pause a plan, to hand the owner's skip/edit of plan steps to the model, and to ask about a plan that went unchanged for many rounds. Errors are logged, not fatal. |
| `turnAgent`, `onRequest`, `viewMessages`, `serverCompaction`, `scrubToolResult`, `approvalNote`, `turnDone`, `turnEnd`, `onSteer`, `holdResume` | Per-turn and per-result hooks. Errors are logged, not fatal. |
| `inbox` | Notices: `ctx.inbox.publish` posts a card in the Bot chat. `act` for its inline buttons, `reconcile` run once per boot after `start`. |
| `connect`, `disconnect`, `connectVia`, `connectFirst`, `account`, `status`, `purge`, `purgeSource` | App connection lifecycle. `status` of `needs_connection` / `error` removes the plugin's tools. |
| `provides`, `consumes` | Slot implementations offered / slots used (`slots.ts`). Unavailable while a consumed slot has no ready provider. |
| `triggerInfo` | One of its `triggers` as a Bot's routine has it: `words` for the owner, `problem` when it can never fire (refused on save, shown as the routine's `needs` later). A plugin that keeps a place per routine uses `ctx.triggers.forPlugin(id).routines(event)` and `.start(routineId, payload, until?, ref?)`, which says whether the event was taken, and `.missed(routineId, payload, why, until?, ref?)` for one that came and went without a run: it goes behind "Run now" of the card that says so. `.retold(routineId, ref, left)` takes what a newer event tells again out of a kept one. A plugin with one place for all of them (Gmail) uses `.fire(event, payload, key, allow, ids)`, whose `refused` names the routines that could not take it (too many events wait, or it had its 30 runs of the last hour), and asks `.room(routineId)` before it offers those the event again: that is also false while 20 events are on the routine's cards. `.fits(payload)` says whether a run would get all of it, and `.barred(routineId, payload, problem, more)` puts on a card how much the plugin still kept for a Bot that may not have it any more. Only a button of that card lets go of it, and the plugin is asked first (`eventsNow`). `.waits(routineId, more)` says whether the plugin keeps more that the Bot may have: that card then says so while its own events take the room, so that a button there helps. A `problem` also stops an event that already waited: it goes on a card. |
| `eventsNow` | Asked before events given with `start` or `fire` run late (after a plan reset, behind a long run, as a retry): per `ref` the event as it is by now, `null` when it no longer counts, `{ problem }` when the Bot may not have it any more (it goes on a card), or nothing to run it as it was. Also asked when the owner presses a button of the card from `.barred`: `null` means the Bot may have it again and the plugin gives it by itself. |
| `claimAttachments`, `attachments`, `boxMounts`, `beforeBoxStop`, `onAgentCreate`, `onAgentCopy`, `onAgentDelete`, `onRoutineRemove`, `ownsRoutine`, `bundle` | Attachments, box, Bot lifecycle, package bundling. `onAgentCopy(ctx, from, to)` carries a plugin's own per-Bot settings to a duplicated Bot (never a login, grant, chat or memory); it is sync, and a throw undoes the copy. `ownsRoutine(ctx, id)`: true for a routine that belongs to a record of yours (a canvas refresh, an outcome's check), so it is never copied to another Bot or written into a Bot file. |
| `backupSecrets`, `restoreSecrets` | For a plugin whose data needs something kept outside the data folder, such as a key in the OS keychain. `backupSecrets(ctx, note)` returns named text values that the backup seals inside its encrypted snapshot. It calls `note` with one plain line when they will not open all of the plugin's data. `restoreSecrets(ctx, targetRoot, values)` runs after a restore into a new folder, with the plugin's own values only, or `undefined` when the backup has none; it puts them where a server started on that folder will look and returns one plain line when some of its data there will not open. Asked of every registered plugin, enabled or not. Never write a value to a file or a log. The vault uses them for its Keychain key. |
| `suggestable`, `listed`, `hidden`, `childExcluded` | Visibility to the Bot / Plugins page; subagent children never get the tools. |
| `client` | `{ desktop?: string; ios?: 'generic' \| 'bespoke' }`, metadata only. Plugins whose iOS card is hand-drawn set `ios: 'bespoke'` and omit `cards` (`computer`, `claude-code`). |

`parseViewing(raw)`: http parses only `kind`, `id`, `version`, `url` and `title` of a `viewing` ref on `/api/sendPrompt`; each plugin validates and returns its own extra fields (canvas: `point`) and throws `HttpError(400)` on bad input. Unknown keys are dropped. `onRoutineRemove(ctx, id)` runs from the scheduler when a routine is removed (canvas unpins its live-refresh link). Usage reporting routes (`/api/usage`, `/api/usage/range`) live in the hidden `usage` plugin; the ledger itself (`ctx.usage`) stays core storage. The rest of the old http.ts routes are plugin `routes` too, under the same auth: `/api/skills*` and `/api/suggestions*` in `core` (it owns the `skill`/`suggest` tools; `plugins/core/skillroutes.ts`), `/api/tasks*` in `agents` (it owns `task`), `/api/machines` and `/api/uc/credential` in `computer` (the bridge's paired computers; a device may mint only its own credential). http.ts keeps only `/uc/*` (machine-credential auth, bridge.ts).

### Core sections

A plugin stays a separate module registered through the same hooks, but may be presented inside the Core card instead of as its own plugin: `partOfCore: true` (always on, no switch; `idsFor` unions it at read time so stored Bot lists stay as they were) and/or `coreSection` (the section it is listed under: `Basics` is the default for `partOfCore`, then `Generative UI`, `Code`, `Computers`, `Self-improvement`; order in `CORE_SECTIONS`, apps.ts). A plugin with `coreSection` but not `partOfCore` keeps its own per-Bot switch and its own defaults, shown inside its section. Decks are tools of the `genui` plugin (`plugins/genui/deck/`), not a plugin. The no-network sandbox (`src/sandbox/`) is core infrastructure with no switch. A migration of stored ids (the `deck` -> `genui` one is `plugins/core/sections.ts`) must stay fast: no shell-outs in `migrate`.

## 3. Lifecycle and Stop all

Boot is `recover()` in `packages/server/src/ctx.ts`, in this order:

1. Static checks at construction: `checkDeclarations` (`registry.ts`) runs `checkSafety` per manifest, then fails boot if a manifest has `jobs`, `threads` or `start` without `halt()`, or two plugins claim one table. Settings schemas are checked for safety-key names (section 5).
2. `migrate(ctx)` for every plugin, awaited in order. Runs every boot, so it must be idempotent. Errors are logged, not fatal.
3. `ctx.plugins.start()`: each plugin's `start(ctx)` (its returned function is called by `stop()`), then the kernel job runner `startJobs`.
4. `inbox.reconcile()`, then each plugin's `booted(ctx)`, then the scheduler.

`halt` is required for anything that keeps work alive on its own (jobs, threads, `start`), because Stop all must be able to reach it. Stop all is `loop.interruptAll()` (`loop.ts`, triggered by `POST /api/stop-all` and setting `halted`):

- aborts isolated runs and aux runs,
- for each plugin, in isolation: `threads.interruptAll(ctx)` then `halt(ctx)`; a throw or a rejected Promise is logged and never blocks the rest. A returned Promise is not awaited. The numeric return of `halt` is counted,
- `abortJobs(ctx)` aborts every in-flight job run via its `AbortSignal`.

While `settings.halted` is true the job runner skips ticks (`jobs.ts`); a tick is also skipped while the previous run is still going. Each job interval is `unref`'d. There is no cron yet: `every` is milliseconds.

Per-Bot Stop (`stopWorkers` in `loop.ts`) cancels the Bot's subagent tasks, then calls each plugin's `haltAgent(ctx, agentId)` and sums the returned counts. A throw is logged. Use it for in-flight work that belongs to one Bot (a coding session, a live run).

`halt.test.ts` pins that Stop all survives throwing and rejecting hooks and still denies parked approvals.

## 4. Scoped ctx

Every plugin hook and tool receives a proxy of `Ctx`, not the real one (`plugins/scope.ts`, `scopeCtx`; the registry hands out per-manifest views and tool run sites use `ownerCtx`). `core` gets the raw ctx. A violation throws `PluginScopeError(plugin, key, msg)`. The throw is the default; tests inject a different `warn` handler.

| Access | Throws when |
|---|---|
| `ctx.settings.put(patch, 'owner')` (the second argument is required; HTTP routes pass the caller's kind), and every other Settings write: `setHalted`, assigning `lockedOn` or `onChange` | `patch` has a key in `SETTINGS_SAFETY`, `loop.profile`, `loop.globalInstructions`, `loop.maxRounds`, `loop.subagentMaxConcurrent`, `loop.subagentMaxRounds`, `assistant.danger` or `assistant.decide`. `SETTINGS_SAFETY` is `OWNER_SETTINGS_KEYS` (`packages/protocol/src/ownerKeys.ts`, the keys a paired device cannot change over HTTP) plus `capabilities`: `halted`, `autonomy`, `autonomyOverride`, `approvalModes`, `toolPolicy`, `trustedDomains`, `autoReview`, `disabledPlugins`, `capabilities`, `agentBox`, `runOn`, `customProviders`, `allowUnsignedPlugins`, `workflowsEnabled`, `pluginCatalog`, `allowWebhooks`, `holdWebhooks`, `routineGateScripts`, `agentSchedules`, `instanceName`, `modelOverrides`, `usageConfig`, `usageSources`, `reviewerModel`, `fallbackModel`. The patch is read once and the write gets that copy |
| `ctx.agents.update(id, patch)`, `agents.create`, `agents.setMode`, `agents.grantTool` | the write sets a key in `AGENT_SAFETY` (`OWNER_AGENT_TRUST_FIELDS`): `skipPermissions`, `autoMode`, `allowTools`, `approvalModes`, `autonomy`, `autonomyOverride`, `agentBox`, `runOn` or `skills` |
| `ctx.approvals` | any access (kernel-only; only `core` gets it) |
| `ctx.gate` | the manifest lacks `gate`. `ask` (the approvals gate, which accepts `skip`), `settle` (allow-once or deny only), `isPending`, `chatRuleHit`, `ttlMs`, `runOwnerTool`. Built-ins only, pinned in the contract test |
| `ctx.bridge` | the manifest lacks `host_shell` |
| `ctx.vault.<anything but scrubAll>` | the manifest lacks `vault:resolve` (`scrubAll` is redaction only, so it is always allowed) |

A manifest without `capabilities` declares none. Per-ctx kernel state is keyed through `CtxWeakMap` / `CtxWeakSet` (`rawctx.ts`), so the proxy and the raw ctx share it.

`rawCtx(ctx)` (`rawctx.ts`) returns the real ctx behind a proxy. It is the kernel-only escape. Use it only in code that runs on the owner's authority, such as an owner-only route or the kernel remembering a site the owner approved (`loop.ts`, `addTrustedSite(rawCtx(ctx), site)`). Never use it to reach around a scope error from a tool or hook that the Bot can trigger.

## 5. Settings

`settings: SettingsSchema` in the manifest declares fields; values live in `settings.plugins[id][key]`. Field kinds (`packages/protocol/src/plugin.ts`):

- `toggle` (`default: boolean`)
- `select` (`options: {value,label}[]`, `default`)
- `number` (`min`, `max`, `default`)
- `text` (`default`, `multiline?`)

All take `label`, optional `desc` (one sentence under the label), and optional `legacy`. `devOnly: string[]` hides keys unless Dev mode is on.

Rules (`packages/server/src/settings.ts`):

- A field key or `legacy` name may not be a safety key, or match `/skip|approv/i`; the server throws at boot. The schema is the only thing that can write `plugins[id]`: `put()` rejects unknown plugins, unknown keys and bad values with 400.
- `legacy` names the old flat top-level key. Today: `docDiffs` (docs), `dashboardStyle`, `dashboardStylePrompt` (canvas), `rerank` (retrieval). `voiceAckMs` (archived voice plugin) is no longer declared: an old client may still send it and it is ignored. These are mirrored both ways on write and read, because older app builds and some current clients (iOS, parts of desktop) still read the flat key. A stored flat key wins on read (an older build may have written it after a rollback).
- Migration copies `legacy` values into `plugins[id]` once per version (`PLUGINS_V`, currently 2; bump it when a release adds `legacy` fields). It never deletes the flat key, so a rollback build keeps working.
- Whole-object PUT-backs echo `plugins`; unchanged entries are dropped so a removed field cannot 400 every save.

Desktop: `plugins/SchemaSettings.tsx` renders a plugin's schema as rows and writes `{ plugins: { [id]: { [key]: value } } }`. A plugin that needs more ships `settings.tsx` exporting `settingsPages`, or places `<SchemaSettings id="..."/>` inside a page (`pages/SettingsContext.tsx` does this for retrieval).

## 6. Cards

A widget (`ctx.widget`, `WidgetType`) is an interactive transcript card. `cards[type].model(data, state)` returns a `CardModel`:

```ts
{ title, chip?, lines: string[], rows: { id, title, detail?, done?, toggle?: CardAction }[], actions: CardAction[] }
CardAction { label, action, input?, primary?, textKey?, url?, confirm? }
```

The transcript (`transcript.ts` via `tx.cardOf`, wired in `ctx.ts`) calls the owning plugin's spec when a widget entry is added or its data/state changes and stores the result as `body.card` beside the data. A throw is logged and the card is omitted (`cardattach.test.ts`). `action` is a name from the widget's `actions`. Keep `model` pure and tolerant: it receives stored data.

- Desktop does not read `body.card`. It renders widgets with its own React in `plugins/<id>/widgets.ts(x)` (`renderers`, keyed by widget type).
- iOS: `WidgetCards.resolve` (`WidgetCards.swift`) uses the SwiftUI view for types in `WidgetCards.custom`, else the server's `card` (`WidgetCardModel(card:)`, lenient decode), else the built-in switch. So a new widget with a `CardSpec` gets a phone card with no Swift change; a bespoke view means adding the type to `custom` and a view in `EntryRow.swift`.

## 7. Safety

The kernel owns, and plugins cannot change:

- `gateDecision` and the tool pipeline (`toolpipeline.ts`), approvals (`approvals.ts`), Skip floors (`feel.ts`), auto mode, taint tracking (`snapshot.ts`).
- Sends always ask; `trustedDomains` is owner-only (it is a safety key); Stop all.

Plugins can only add restrictions:

- `risk.floors`, `risk.outbound`, `risk.untrusted`, `risk.untrustedFrom`, `risk.destructive` are unioned with the kernel's. The kernel floor wins; `untrustedFrom` sees only output so it can add taint, never clear it, and one plugin cannot mask another's.
- `risk.surface` is typed but ignored: a plugin-supplied surface could replace a stricter one.
- `ToolDef.skipApproval` (waives the owner's card) is allowed only for ids in `SKIP_APPROVAL_PLUGINS` (`plugins/skipapproval.ts`: `boathouse-browser`, `imessage`). Packages and MCP servers cannot set it; boot or `register` throws.
- A tool with a static string surface starting `host_` requires `host_shell` in `capabilities` (`checkSafety`). Function-valued surfaces cannot be checked statically.

Server tests that enforce this. `.github/workflows/pr.yml` runs the contract and boot tests on every PR, whatever it changes:

- `plugins/contract.test.ts`: (a) plugins may not import `approvals`, `feel`, `toolpipeline`, `automode` (the pure helpers they need live in `gateapi.ts`, whose export names are pinned), and the built-ins declaring `gate` are pinned; (b) floors/outbound never lower a gate outcome, for every built-in tool, and `untrustedFrom` only adds taint; (c) `checkSafety` holds for every built-in, and boot refuses jobs/threads/start without `halt`; (d) `scopeCtx` throws on the section 4 cases.
- `plugins/boot.test.ts`: boots every built-in with the throwing scope handler, calls the read hooks, runs Stop all and `stop()`, and fails on any `PluginScopeError`, scope message or failed `migrate` in the log.
- `plugins/halt.test.ts`, `jobs.test.ts`, `scopewire.test.ts`: Stop all isolation, job runner, scope wiring.

## 8. New plugin checklist

1. `packages/server/src/plugins/<id>/index.ts` with a default-exported `PluginManifest`; add it to `BUILTIN` (`plugins/builtin.ts`).
2. Declare `capabilities` for what the ctx must reach (`host_shell` for `host_*` surfaces and `ctx.bridge`, `vault:resolve` for vault reads). Do not touch safety keys from a hook; `ctx.approvals` is kernel-only. Needing to ask the owner or run a tool as them means `gate` (built-ins only, owner review); pure helpers come from `gateapi.ts`.
3. Anything with `jobs`, `threads` or `start`: write `halt()` (and `haltAgent` if work is per Bot). Make `start` return its stop function. Use `unref`'d timers and an `AbortController` so Stop all works.
4. State: `collections` or `schema`; make `migrate` idempotent.
5. Mark untrusted-result tools in `untrusted` / `risk.untrustedFrom`, send-like tools in `outbound`, and add floors via `risk.floors` if needed. Do not set `skipApproval`.
6. Settings: a `settings` schema (add `legacy` only to adopt an existing flat key, and bump `PLUGINS_V`). Desktop `settings.tsx` only if the schema is not enough.
7. Widgets: `widgets` plus `cards` for iOS; desktop `plugins/<id>/widgets.tsx`. If iOS draws it by hand, set `client.ios: 'bespoke'`, omit `cards`, and add the type to `WidgetCards.custom`.
8. Run `plugins/contract.test.ts` and `plugins/boot.test.ts` (`pnpm --filter @tabs/server test` for the whole package is slow) plus `pnpm typecheck`.

## MCP servers: web address and local command

Works:

- **Web address** (streamable HTTP, optional bearer token), from Apps > Add server or a package that declares a public https URL.
- **Local command** (stdio), owner only: added from Apps > Add server > Local command on the home Mac, or through `POST /api/apps/mcp/local` with the owner token. A paired device, a Bot tool, a plugin package, a link or a capture endpoint cannot create one (`plugins/packages/validate.ts` is strict: a `command` or `transport` key fails validation; the open `/api/apps/mcp/connect` route refuses every local-command field).
- Both kinds get the same trust model: tools prefixed `mcp_<id>_`, Ask by default, output wrapped as untrusted, tool list hash-pinned with an owner review diff, 30 calls a minute.
- A local command runs with an empty environment plus `PATH`, `HOME` (a per-server scratch dir under `<data root>/mcp-scratch/<id>`), `TMPDIR`, `LANG` and the variables the owner entered (sealed like bearer tokens, never returned). It runs under a macOS seatbelt profile (`plugins/mcp/sandbox.ts`): writes only in scratch, reads only system paths, scratch, the command's install prefix and the owner's "Folder access" grants, no loopback to Tabs' own port, no unix sockets except DNS, no Apple events, pasteboard or keychain daemon, no LaunchServices (`open`) and no preferences daemon (other apps' settings), signals only to itself and its own process group, and a message over 8 MB stops the server. Without the sandbox (not macOS, or the owner ticked "Run without sandbox on this Mac") it is labelled "Not sandboxed"; without that tick an unsandboxable server refuses to start.
- One process per server, started on first use, restarted with backoff (3 tries, then "Stopped" with the redacted stderr tail), stopped on remove, disable, idle (15 min) and shutdown (SIGTERM then SIGKILL to its process group); an `sh` watchdog kills the group if Tabs is killed outright. stderr goes to `logs/mcp-<id>.log` (256 KB, one rotation).
- Pasting a Claude Desktop / Cursor / `.mcp.json` `mcpServers` block fills the add form; nothing starts until the owner presses Connect.

Does not work: running a local command in the Bot's computer, OAuth for HTTP servers, resources, prompts, sampling, elicitation, the parts of a Claude Code plugin other than its skills, URL MCP servers and `mcp_tool` hooks (`.claude-plugin/plugin.json` is imported by `packages/claudeplugin.ts`; its agents, commands and local-command servers are skipped), editing a local command from the UI (the owner API `PUT /api/apps/mcp/servers/:id` does it), and SSE-only servers.
