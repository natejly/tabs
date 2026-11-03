# Plugin architecture refactor: sizing (2026-11-02)

*Read-only estimate against `origin/build` @ `4c718086` (worktree `wt-plugin-arch`). Every number below comes from `wc -l` or `grep` on that tree. Server paths are relative to `packages/server/src/` unless they say otherwise. Background: `/tmp/plugarch/plugin-scoping-deepseek-1102.md`.*

---

## 1. Exec summary

**Verdict: L by lines touched, M by design risk.** Most of what "every feature is a plugin" means already exists on the server. What's left is mostly moving client-side code and plugging a dozen leaks in the kernel. It is not a rewrite.

| Measure | Number |
|---|---|
| Server code (excluding tests) | 51.5k LOC. **33.3k (65%) is already in 51 built-in plugins** (`plugins/<id>/`), and 18.2k is core |
| Server tests | 297 files, 50.9k LOC |
| Plugin manifest | `PluginManifest` (`plugins/types.ts:41`) already has 50+ hooks: tools, widgets, guide/context (prompt), routes, start/migrate (jobs), inbox, threads (incl. `interruptAll`), slots, purge/connect/disconnect |
| `prompt.ts` | 153 LOC and imports nothing from plugins. Prompts are already plugin-contributed (24 plugins set `guide`, 4 set `context`) |
| Kernel leaks | **~15 hardcoded tool-name literals** (`host_*`, `box_*`, `host_session_*`) in `approvals.ts`, `feel.ts`, `automode.ts` and `loop.ts`, plus imports of voice, vault, codex/cursor and computer in `loop.ts` |
| Desktop renderer | 37.0k LOC plus 10.8k test LOC and 122 e2e specs. About **10k LOC is feature-specific**, spread over **4 separate extension seams**: `widgets/<id>/` glob (1,569 LOC, 9 folders), `components/apps/views.ts` `appViews` map (8 plugins), `lib/pluginHost.ts` (5 plugins), and hand-written `pages/Settings*.tsx` (2,325 LOC) |
| iOS | 14.3k LOC app/kit plus 2.6k test LOC. Cards are a **hardcoded `switch` on widget type** (`BoathouseKit/WidgetCards.swift`, 178 LOC) plus special cases in `EntryRow.swift` (863 LOC), `ChatView.swift` and `Phone.swift` |
| Settings | One global `Settings` interface (`protocol/src/index.ts`, 38 fields). About 10 of them belong to a single feature. There is no settings schema per plugin |

**Estimated work for the full target** (one plugin module per feature on server, desktop and iOS; the kernel owns only loop, gate, taint and Stop all; `Ctx` scoped by capability):
- **~20k LOC touched.** About 75% of that is mechanical moves and import rewrites, and **~3k LOC is net new** (interface, schema-driven settings form, generic iOS card, capability-scoped `Ctx`, contract tests).
- **15–18 PRs over 6 phases.**
- **About 9–12 working days with ~3 parallel Opus sessions**, or ~3.5 weeks with one session.

**If you stop after Phase 2** (interface, two pilots, kernel leaks fixed, desktop seams unified), it is **M**: ~6k LOC, 6 PRs, ~4 days.

---

## 2. Feature inventory

**Column notes:**
- **Server LOC** is code / tests inside `plugins/<id>/` only. Some features also have tests at the top level, such as `google*.test.ts`.
- **Desktop LOC** covers the feature-specific files named.
- **iOS** is the number of non-test Swift files that mention the feature. It is a grep count, so it overcounts shared files.

| Feature | Server LOC (code/test) | Tools registered | Cards (server → desktop → iOS) | Settings | Desktop LOC (files) | iOS | Coupling into `loop.ts` / `prompt.ts` / gate |
|---|---|---|---|---|---|---|---|
| **Google (Gmail, Calendar, Drive, Tasks)** | `google` 2,752/344 | `plugins/google/tools.ts`. Required access level in the `NEED` map (`:592`) | `widgets` (`google.email/.thread/.draft/.event/.agenda/.tasks`) → `widgets/google/` (747) → hand-written cases in `WidgetCards.swift:55-99`, plus `EntryRow.swift:86`, `ChatView.swift:147`, `Phone.swift:318` | Per-account level stored in the plugin. No `Settings` field | 1,372 (`widgets/google`, `GoogleAccounts`, `composer/*`, `CalendarGallery`) | ~13 | Gate: none (outbound/untrusted lists go through the manifest). `feel.ts` `SEND_NAME` catches `*_send/reply` by name. **Cleanest feature** |
| **Chrome control** | `chromectl` 1,043/1,318, `chromeimport` 641/1,128 | Manifest `tools`. `policy.ts` has `READ_ONLY`/`classify`/`decide` | No widgets → `ChromeView`, `ChromeImport`, `ChromeLogins` → none | `trustedDomains` (global, safety) | 302 (+ `chromeimportDesktop` in pluginHost) | ~11 | `_sensitive` floor input. `sites:set` writes `trustedDomains` using only the capture token (`broker.ts:102`) |
| **Claude Code** | `claude-code` 3,419/3,815, plus `code` 404, `coding` 107 | Manifest. `runner.ts` `assertSafe` | `widgets` → `widgets/claude-code` (50) + `components/code/*` (768) → `Workers`/session cards on iOS | Plugin store. Repos in `ReposSettings` | 967 (+ `codingDesktop`) | ~20 | `threads` driver. `prompts.ts:159` `skipAllows` → kernel `skipFloor`. `loop.ts:762` comment says the plugin owns its sessions for Stop all |
| **Cursor / Codex** | `cursor` 492/294, `codex` 525/259 | Manifest | Tool cards only | none | (shared with code/) | shared | **`loop.ts:763` regex `/^(codex\|cursor):/`** for Stop-a-Bot. `feel.ts` mentions both |
| **Computer (boxes)** | `computer` 3,274/3,119 | Manifest (`box_*`) | `computer.handoff/.newfiles/.delivered` → `widgets/computer` (125) → **`EntryRow.swift:85` HandoffCard**, `Phone.swift:260` | `agentBox` (global) | 462 (+ `SettingsComputer` 157) | ~33 | **`approvals.ts:72,259`** (`box_shell`), **`feel.ts:89,229`** (`box_`), `loop.ts:1034,1120` (`where`, `computer` attachments), `beforeBoxStop` hook |
| **Mac (host_shell)** | `mac` 299/114 | Manifest (`host_*`) | Tool card | Per-chat grant in memory | — | — | **Heaviest gate coupling:** `approvals.ts:72,85,102`, `automode.ts:26,53`, `feel.ts:91,202,205`, `loop.ts:1567,1623,1649` |
| **Devices** | `devices` 322/546 | Manifest. `principal`/`publicRoutes` | none | `SettingsDevices` page | 187 | ~25 (pairing) | `ACCOUNT_NAME` floor regex (`feel.ts:218`) |
| **Memory** | `memory` 464/286, `optmem` 476, `retrieval` 1,222 | Manifest (`memory_*`) | none → ToolCard icon `ToolCard.tsx:76` | `SettingsMemory` (166) | 166 | ~4 | E7 taint on recall (`plugins/memory/index.ts:81`) already sits in the plugin. `toolpipeline.ts` mentions it twice |
| **Canvas / docs / genui / files** | `canvas` 232, `genui` 218, `docs` 82, `deck` 170, `files` 2,594/2,398 | Manifest | Canvas/doc entry cards → `entries/CanvasCard`, `DocCard`, `viewers/*` (1,477), `genui/*` (806) → `EntryRow.swift:70-76` DocCardView | `dashboardStyle`, `dashboardStylePrompt`, `docDiffs` | 2,409 | ~10 | `approvals.ts:72` exempts `files`/`canvas` by plugin id. Uses the BUI parser (`protocol/src/bui`, 1.6k LOC) |
| **Voice** | `voice` 1,204/1,059, plus `voiceRoute.ts` 34 in core | Manifest (`voice_speak`) | n/a (overlay) | `voiceAckMs` + `SettingsVoice` (244) | 1,302 (VoiceHost/Panel, Talk, overlay; `voiceDesktop` + main `voicePlugin.ts`) | ~25 (`HandsFree` 742, `SpeechStream` 644) | **`loop.ts:18,426-430`** imports `routeVoiceModel`/`spokenPreface`. `loop.ts:1405-1412` `voice_speak` handoff. **Hardest** |
| **Meetings** | `meetings` 1,287/274 | Manifest | `widgets` → `widgets/meetings` (33) + `components/meetings` (556) | `MeetingsSettings` | 641 (+ `meetingsDesktop`) | ~3 | none found |
| **Vault** | `vault` 783/1,019 | Manifest (`vault_*`). Installs `ctx.vault` | none | `VaultView` | 209 | ~3 | **`ctx.vault` is a kernel hook:** `loop.ts:305,1525,1663`, `toolpipeline.ts` ×2, floor `VAULT_ANY` (`feel.ts:217`). Correctly stays a kernel concern |
| **iMessage** | `imessage` 609/0 | Manifest | `widgets` → `widgets/imessage` (99) | none | 253 | — | `SEND_NAME` covers `imessage` |
| **Crew / routines / proactive / briefings / backup** | 1,005 / 593 / 726 / 245 / 483 | Manifest | Routine cards (`RoutineCard`), inbox | `crew`, `activity`, `healthDigest` | ~600 (`BriefingsView`, `BackupView`, `Routines`) | some | Routine taint (`loop.ts:1052`). The scheduler is core |
| **Telegram** | **does not exist** | — | — | — | — | — | Only appears in a `Platform` enum value (`capabilities.ts:6`), a `present.ts:116` comment, and `api.telegram.org` in `SEND_CMD`. **Greenfield.** It would be the first plugin written against the new interface |

**Where the shared seams live today:**
- **Tools:** `BUILTIN` in `plugins/builtin.ts` (51 imports) → `buildSnapshot` (`snapshot.ts:136`) → `runTool` (`loop.ts:1604`) → `gateDecision` (`toolpipeline.ts:25`).
- **Cards:**
  - The server declares `widgets` in 11 plugins.
  - Desktop discovers them with `import.meta.glob('./*/index.{ts,tsx}')` (`widgets/registry.ts`), so adding a card needs no core edit.
  - iOS does not discover anything: `WidgetCards.model(type:)` is a hand-written switch.
- **Settings:** global `Settings` + `SettingsStore` (`settings.ts`, 295 LOC), plus 8 hand-written desktop pages and 3 iOS settings views (291 LOC).
- **Background jobs:** `start()` in 6 plugins, `migrate()` in 4, `inbox.reconcile` in 6, `threads` in 2. The scheduler and routines are core (`scheduler.ts`, `tasks.ts`).

---

## 3. Proposed plugin interface

The rule is to extend `PluginManifest`, not replace it. The new fields are `capabilities`, `settings`, `cards` (the portable model), `jobs`, and the client manifests. Everything already in `types.ts` keeps its meaning.

```ts
// packages/protocol/src/plugin.ts  (shared by server, desktop and iOS codegen)
export type Capability =
  | 'net' | 'net:google' | 'host_shell' | 'box' | 'fs:files' | 'fs:dataRoot'
  | 'credentials' | 'vault:resolve' | 'db:own' | 'inbox' | 'triggers'
  | 'threads' | 'loop:runTurn' | 'settings:own'       // never 'settings:safety'

export interface PluginManifestV2 {
  id: string; name: string; version: string
  /** What this plugin's Ctx proxy exposes. Anything not listed throws at runtime. */
  capabilities: Capability[]
  /** Risk metadata the gate reads. These can only TIGHTEN (see §4). */
  risk?: {
    outbound?: string[]; untrusted?: string[]; destructive?: string[]
    floors?: Partial<Record<string, ('send' | 'payment' | 'vault' | 'account')[]>>  // tool -> extra floors
    surface?: Record<string, Surface>
  }
  settings?: SettingsSchema      // plugin-owned keys only, under settings.plugins[id]
  cards?: Record<string, CardSpec>
  client?: { desktop?: string; ios?: 'generic' | 'bespoke' }
}

export interface SettingsSchema {
  fields: Array<
    | { key: string; kind: 'toggle'; label: string; default: boolean }
    | { key: string; kind: 'select'; label: string; options: { value: string; label: string }[]; default: string }  // select, not type
    | { key: string; kind: 'number'; label: string; min: number; max: number; default: number }
    | { key: string; kind: 'text'; label: string; default: string; multiline?: boolean }
  >
  devOnly?: string[]             // keys hidden unless Dev mode is on
}

/** Portable card: a generalisation of iOS WidgetCardModel (title/chip/lines/rows/actions). */
export interface CardModel {
  title: string; chip?: string; lines: string[]
  rows: { id: string; title: string; detail?: string; done?: boolean; toggle?: CardAction }[]
  actions: CardAction[]
}
export interface CardAction { label: string; action: string; input?: Record<string, unknown>; primary?: boolean; textKey?: string; url?: string; confirm?: boolean }
export interface CardSpec { model(data: unknown, state?: string): CardModel | undefined }
```

```ts
// packages/server/src/plugins/types.ts: additions to the existing PluginManifest
export interface PluginManifest extends /* existing */ PluginManifestV2 {
  // existing: tools, widgets (actions + parse), guide, context, routes, start, migrate, inbox, threads, ...
  /** Declarative jobs. The kernel schedules them, applies halt, and audits each run. Replaces ad-hoc setInterval in start(). */
  jobs?: { id: string; every?: number; cron?: string; run(ctx: PluginCtx, signal: AbortSignal): Promise<void> }[]
  /** Required whenever jobs, threads or start exist. Called by Stop all. Must resolve within 5 s. */
  halt?(ctx: PluginCtx): Promise<void>
  /** Lifecycle, in order: migrate → start → booted → (enable/disable) → halt → stop. */
  enable?(ctx: PluginCtx, agentId?: string): void
  disable?(ctx: PluginCtx, agentId?: string): void
}
/** Ctx narrowed to declared capabilities. settings.put rejects safety keys. No approvals writes. */
export type PluginCtx = Omit<Ctx, 'approvals' | 'settings'> & { settings: PluginSettings; self: { id: string } }
```

```ts
// packages/desktop/src/renderer/src/plugins/<id>/index.ts: one module per feature
// It merges today's widgets/<id>, appViews[id], pluginHost entries and the Settings page.
export default {
  id: 'google',
  cards: { 'google.email': EmailCard, 'google.event': EventCard },  // bespoke React. Falls back to <GenericCard model>
  reviews: { 'google.draft': DraftReview },
  appView: GoogleAccounts,
  settingsSection: undefined,        // omit → rendered from the server SettingsSchema
  screens, shortcuts, ipc,           // existing DesktopPlugin fields
} satisfies DesktopPluginModule
```

**iOS card strategy** (this is the biggest risk, see §6):
1. **Default (generic).** The server sends `card: CardModel` next to the widget's `data`, built from the plugin's `CardSpec`. The iOS app has one view, `GenericCardView(model:)`, which grows out of today's `WidgetCards` struct. Actions post to `/api/widgets/:id/action` as they do now. Once this ships, a new plugin's card shows up on iOS without a Swift change or an App Store build.
2. **Bespoke (opt-in).** A small `[String: (WidgetBody) -> AnyView]` registry in `EntryRow` replaces the inline `if w.type == ...` chains. It covers `computer.handoff` and `google.event` (RSVP) and checks the registry before falling back to generic.
3. **Later.** Rich interactive cards can use BUI (`protocol/src/bui`, already parsed and limited on the server), but only once a SwiftUI BUI renderer exists. It is out of scope here.

---

## 4. Safety: the gate stays in the kernel

The difference from DeepSeek Harness is deliberate. There, approval policy and the sandbox are plugins, and `cordis.patch.yml` can set the policy to `never`. In Boathouse, **plugins describe risk and the kernel decides.**

The kernel keeps (and plugins may not import or override):
- `gateDecision` (`toolpipeline.ts:25`) and `Approvals.gate`/`alwaysHuman` (`approvals.ts:101`)
- `skipFloor` (`feel.ts:431`), automode floors (`automode.ts`), taint state and propagation (`loop.ts:1438,1492,1198,1202`)
- `halted` + `interruptAll` (`loop.ts:768`), `actionHash` integrity, and audit

**Enforcement:**
1. **Metadata can only tighten.**
   - The kernel computes `floor = kernelFloor(name, input) ∪ plugin.risk.floors[name]`, and `outbound = kernelSendLike ∪ plugin.risk.outbound`.
   - Nothing in the manifest can remove a floor, clear taint, or mark a tool `readOnly` if the kernel classifies its input as send, pay, host or vault.
   - `skipApproval` stays limited to built-ins through an explicit allowlist in `checkDeclarations` (`ctx.ts`). A manifest from anywhere else that sets it fails at boot.
2. **Move the kernel leaks out of name literals and into declared surfaces.**
   - `host_*`/`box_*` checks in `approvals.ts:72,85,102,259`, `automode.ts:26,53` and `loop.ts:1567,1623,1649` become reads of `def.surface` (`host_shell`, `box_shell`) set by the `mac`/`computer` manifests.
   - The kernel keeps the fixed rule "surface `host_*` ⇒ alwaysHuman". A renamed tool cannot slip out of it, because the surface is checked against the plugin's declared `capabilities` (`host_shell` capability required) at boot.
3. **Scoped `Ctx`.**
   - Each plugin gets a `Proxy` over `Ctx` limited to its `capabilities`.
   - `settings.put` rejects safety keys: `halted, autonomy, autonomyOverride, approvalModes, toolPolicy, trustedDomains, autoReview, disabledPlugins, capabilities`. `agents.update` rejects `skipPermissions, allowTools, approvalModes`.
   - `approvals` isn't exposed at all.
   - This also closes the `sites:set` → `trustedDomains` hole (`chromectl/broker.ts:102`), because the plugin can no longer write that key and must go through an owner route.
4. **Stop all is uniform.**
   - Any plugin with `jobs`, `threads` or `start` must implement `halt()`. The boot check fails if it is missing.
   - `interruptAll` calls every `halt()`. The kernel job runner skips jobs while `halted`.
   - This replaces the `/^(codex|cursor):/` regex (`loop.ts:763`) and the "plugin owns those" comment (`loop.ts:762`).
   - HEAD `4c718086` ("fix-e19-halt-coding") already fixed the Claude Code case. `halt()` makes that the rule instead of a one-off.
5. **Tests that hold the line.**
   - The existing `gatecore.test.ts`, `snapshot.golden.test.ts`, `snapshot.strict.test.ts`, `hardening.test.ts` and `ownergate.test.ts` must pass unchanged.
   - A new `plugins.contract.test.ts` iterates `BUILTIN` and asserts four things: (a) no plugin imports `approvals`, `feel`, `toolpipeline` or `automode`; (b) widening risk metadata never lowers the gate outcome (a property test over `gateDecision` inputs); (c) `halt` is present wherever it is required; (d) scoped `Ctx` throws on safety keys.

---

## 5. Phased migration

The wall-clock column assumes ~3 parallel Opus sessions, each driving Sonnet implementers, with you merging. One "session-day" is about 2 PRs.

| Phase | Scope | LOC touched (moved / new) | PRs | Wall-clock |
|---|---|---|---|---|
| **0. Interface + kernel leaks** | Add `PluginManifestV2` fields, `PluginCtx` proxy (warn-only mode), `SettingsSchema` + `settings.plugins[id]` store with a migration, `CardModel` in protocol, `halt`/`jobs` runner. Replace ~15 tool-name literals with `surface`. Move `voiceRoute` out of `loop.ts` behind a `turnRoute` hook. Contract test (warn mode) | ~1.2k / ~1.5k | 2 | 1.5 days (1 session; this is serial and gates everything else) |
| **1. Pilots: Google + Memory** | Google: `CardSpec` for its 6 widget types, generic iOS `GenericCardView`, delete the `WidgetCards.swift` cases, `EntryRow` bespoke registry (event RSVP), desktop `plugins/google/` module, Gmail-trigger poll → `jobs`. Memory: `SettingsMemory` → schema-rendered, ToolCard icon → manifest `icon`, E7 taint stays declared via `untrusted` | ~2.5k / ~0.8k | 3 (server+desktop, iOS, memory) | 2 days (2 sessions) |
| **2. Unify desktop seams** | Merge `widgets/<id>`, `appViews`, `pluginHost` and per-feature Settings pages into `renderer/src/plugins/<id>/`. Generic `SchemaSettings` form. Keep re-export shims one release so tests keep their imports | ~3k / ~0.4k | 2 | 1 day (2 sessions) |
| **3. Easy batch** | docs, canvas/genui/deck (move the viewers as-is), devices, imessage, briefings, backup, routines UI, vault (UI only; `ctx.vault` hook stays kernel) | ~4.5k / ~0.2k | 4 | 1.5 days (3 sessions) |
| **4. Medium batch** | meetings, chromectl/chromeimport (`trustedDomains` → owner route), computer (handoff card bespoke on iOS, `agentBox` → schema), codex/cursor (`halt()`, delete the regex), web | ~4.5k / ~0.3k | 4 | 2 days (3 sessions) |
| **5. Hard batch** | claude-code + code/coding (threads, terminals, hooks → `halt`, 3.8k test LOC), voice (loop hook, overlay window, iOS `HandsFree`/`SpeechStream` stay as bespoke client code; only settings + routing move) | ~4k / ~0.3k | 3 | 2.5 days (2 sessions) |
| **6. Enforce** | Proxy warn → throw, contract test → required, delete shims, `docs/PLUGINS.md` rewrite, Telegram as the first greenfield plugin (optional) | ~0.5k / ~0.3k (+Telegram ~0.8k) | 1–2 | 1 day |
| **Total** | | **~20k touched, ~3.5k new** | **15–18** | **~11–12 working days**, ~9 if Phase 3/4 overlap fully |

Ranked by difficulty, easiest first: docs < devices < imessage < briefings/backup < canvas/genui < vault UI < memory < meetings < web < chromectl < codex/cursor < Google < computer < claude-code < voice.

---

## 6. Risks and mitigations

| Risk | Why it's real | Mitigation |
|---|---|---|
| **iOS card regressions** | iOS is hand-coded (`WidgetCards.swift`, `EntryRow.swift` 863 LOC) and most iOS memories say "device-untested". Any App Store build lags the server | Generic `CardModel` is additive: iOS uses `card` when present and falls back to its current switch until the Google pilot proves it. Extend `WidgetCardsTests.swift` with fixtures generated from the server's `CardSpec` (the `ProtocolFixtureTests` pattern), so drift fails CI. Do one simulator QA pass per phase |
| **Test churn** | 297 server test files and 50.9k test LOC import plugin internals directly (`google*.test.ts`, `imessage.test.ts`, etc.). 179 desktop unit tests and 122 e2e specs depend on component paths | Server plugin folders do not move, only manifests grow, so churn is low. On desktop, keep re-export shims through Phase 5 and delete them in Phase 6 with a codemod. e2e uses `data-*` selectors, not paths |
| **Prompt drift** | Moving `voiceRoute` and context blocks can change prompt bytes and the cache prefix | `snapshot.golden.json` + `snapshot.golden.test.ts` + `promptbudget.test.ts` must stay byte-identical. Any diff is a review stop |
| **Safety regressions** | Replacing name literals with `surface` could unfloor a tool | Phase 0 adds a table test: every built-in tool name → expected `gateDecision` across autonomy × Skip × taint. It runs before and after, and the results must be identical |
| **Settings migration** | Moving `voiceAckMs`, `dashboardStyle*`, `agentBox`, `docDiffs`, `crew`, `healthDigest` and others under `settings.plugins[id]` | A versioned DB migration (the `#276` migrations framework) with dual-read for one release. iOS reads through `/api/settings`, which keeps flat aliases until Phase 6 |
| **Known pre-existing failures hide new ones** | `build-preexisting-test-failures` memory: `core.clean` "room", briefings time, and Node 20 vs 22 ABI | Baseline the failure list on `build` before Phase 0 and diff against it in each PR |
| **Electron and device untested** | Most memories record no Electron or device QA | Each phase ends with `pnpm smoke` plus one packaged-app run (`packaged-app-install`) |

---

## 7. In-process vs isolated; first-party vs third-party

**Recommendation: in-process, first-party only, for this refactor.**
- All 51 plugins are compiled-in code you wrote. Process isolation would add IPC to every tool call and to `scrubToolResult` (which runs on every result) to defend against code you control.
- The scoped `PluginCtx` gives most of the safety value without the cost: no secret reads, no safety-key writes, no approval writes.
- **Third-party extension stays where it already is:**
  - remote MCP (`mcp:*`, tool list hash-reviewed, output always untrusted)
  - data-only packages (`pkg:*`, `validate.ts` `ALLOWED_EXT`, SHA-256 pinned)
  - hash-pinned skills
- **Third-party code plugins, if ever:** run them out of process (a Node `worker_thread` or child process) and give them only the RPC form of `PluginCtx`. Their manifest risk metadata is clamped by the kernel. They need signed packages, which are missing today (finding #10 in the scoping doc). This should be a separate project after Phase 6, not part of this one. Adding it now would recreate DeepSeek's trust gap.

---

## 8. Recommended pilot and decisions for the owner

**Pilot: Google, with Memory as the second.**
- **Google** goes through every seam at once: tools with access levels, 6 widget types on both clients, the iOS hardcoded switch, a background poll (Gmail trigger), an Apps view, outbound/untrusted risk metadata, and a connector. It has no kernel name-literal coupling, so it tests the interface without fighting the gate.
- **Memory** tests the settings schema and the "plugin can declare taint sources but never clear taint" rule (E7).
- **Voice and Claude Code come last.** They carry the most loop and client coupling.

**Decisions for you:**
1. **Size of the commitment.** Do the full target (L, ~15–18 PRs, ~2–2.5 weeks), or stop after Phase 2 (M, ~6 PRs, ~4 days: interface, two pilots, kernel leaks, unified desktop seams)?
2. **iOS cards.** Is a server-built generic `CardModel` with a bespoke opt-in (recommended) acceptable, or do you want BUI rendering on iOS? BUI is much larger and needs a SwiftUI renderer.
3. **Settings layout.** Move feature keys to `settings.plugins[id]` with a migration (recommended), or keep the flat `Settings` interface and only add schemas?
4. **When the scoped `Ctx` starts refusing.** Warn first and refuse in Phase 6 (recommended), or refuse from Phase 0? Refusing early is safer but blocks more PRs.
5. **`trustedDomains` writes.** Confirm that `trustedDomains` becomes owner-route-only, which removes the extension's `sites:set` ability. That tightens safety and changes how the Chrome extension behaves.
6. **Third-party code plugins.** Rule them out for this refactor (recommended: MCP, packages and skills only)?
7. **Telegram.** Build it in Phase 6 as the first plugin written against the new interface? It is greenfield: the code only has a `Platform` enum value and a `SEND_CMD` regex today.
8. **Execution.** Run ~3 parallel Opus sessions with Sonnet implementers on Phases 3–5, merging each PR into `build` when its tests pass (per your standing merge authorization)?
