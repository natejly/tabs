# Capability slots: swappable sandbox, browser, memory, search, transcriber and notify

Status: design, 2026-10-22. Builds on `swarm-integration` (plugin hooks in `packages/server/src/plugins/types.ts` and `registry.ts`, the apps/tool-policy work, the providers work). Edits the batch-2 specs that touch these areas (listed at the end). Owner's words: "if I wanted to swap out providers for memory, or like wanted to use a different browser use or sandbox I want that to be modular." Today plugins **add** features; this adds **swappable implementations** of a capability behind tools that do not change.

Size: medium-large. About 24-30 files and 1,900-2,600 lines including tests: core `slots.ts` with platform-aware resolution plus registry/snapshot/ctx/protocol edits (~500), `box.ts` moved into the `computer` plugin (~60 of real change), the `memory`/`optmem` split with scopes (~200), `web` on the search slot (~80), `local-exec` in the `mac` plugin and `credential-store` under `secrets.ts` (~120), daemon `platform` in hello and the client header (~40), catalog and routes (~110), desktop Settings and Bot editor (~280), tests and contract factories (~650). Ten tasks, each a reviewable commit. The transcriber, notify, secure-approval and audio-capture slots get their interfaces and contract factories here; their first providers land with the voice, meetings, triggers and vault builds.

## Why

The box is `ctx.box`, created in core from `createDockerBox`. Memory is OptMem's SQLite tables with tools that only OptMem understands. Web search is a per-model-provider `if` inside the `web` plugin. A cloud sandbox, a different browser, a hosted memory service or another search API would each mean editing core or rewriting a plugin, and would change the tools the model sees, which breaks prompt caching, standing approvals, tool policy and skills that name those tools.

A slot fixes this once: core names the capability and its stable model-facing tools; a plugin says "I implement sandbox" and the owner picks which one runs. Swapping is a settings change, not a code change.

The same seam carries the platform roadmap. Today the app is Mac-first: the daemon runs `zsh`, chrome-import reads the macOS Keychain, meetings want a ScreenCaptureKit helper, the vault wants Touch ID. Windows and Linux builds, and later a mobile client (a web UI served by the server over Tailscale, or a Telegram channel), each need their own implementation of those native pieces. Making them providers with declared platforms means a new OS is new providers, not core changes, and a client that lacks a native piece sees "Not available on this platform" instead of a broken feature.

## Goals

- Ten slots. Server-side: `sandbox`, `browser`, `memory`, `search`, `transcriber`, `notify`, `credential-store`. Native, varying by OS or client: `local-exec`, `secure-approval`, `audio-capture`. Each has one stable TypeScript interface in core and, where the model sees it, a stable set of tool names, schemas, surfaces and untrusted flags owned by the **consumer** plugin.
- A plugin declares `provides: [{slot, id, label, platforms?, impl}]`. Providers are platform-aware: the registry offers only providers that can run on the current server, connected device or requesting client. One active provider per slot globally, with an optional per-Bot override; native slots default to `auto`, the most specific available provider. Settings › Capabilities (Advanced) picks them.
- A slot with no provider available on the current platform reads "Not available on this platform"; plugins that consume it are unavailable, never broken.
- Swapping a provider never changes a stable tool's name, schema, surface or policy. Provider-specific **extra** tools are allowed (OptMem's `memory_nap`, `memory_zoom`, `memory_forget`) and come and go with the provider.
- An unavailable provider fails closed: tools and routes return a clear error naming the provider and pointing at Settings. Nothing ever picks another provider on its own.
- Every slot ships a contract-test factory; every provider, built-in or third-party, runs it.
- Memory data does not move between providers by itself. Export/import makes it an owner action.
- `box.ts` leaves core. `ctx.box` is gone; the Docker sandbox is a provider inside the `computer` plugin.
- Zero behaviour change for a Bot on today's defaults: identical tool list and request bytes (one documented exception, the memory guide text; see Tests).

## Non-goals

- A marketplace or install flow for providers. Providers are built-in plugins in this repo; a third-party provider is a plugin folder added to `BUILTIN`, like any plugin today.
- Running two providers of one slot for one Bot at once (memory A and B merged, two sandboxes). One active provider per slot per Bot.
- Automatic data migration between memory providers.
- Making the model layer (`providers/`, `ClaudeClient` router) a slot. It stays separate; see "The model layer is not a slot".
- The `browser_*` toolset itself. This spec defines the browser slot and reserves the tool names; the tools are a follow-up spec.
- New providers beyond today's: Docker sandbox, box Chromium browser, OptMem memory, model-side and Brave search, `zsh` local-exec, `file` credential store. OpenAI transcription, ntfy, Touch ID/password approval and the audio-capture providers land with their own specs (voice, triggers, vault, meetings) as providers.
- The Windows and Linux daemons and the mobile client themselves. This spec makes them providers and a client platform; building them is later work.
- Text-to-speech, image generation, embeddings and other capabilities. Add a slot when there is a second implementation worth swapping to.

## Anti-goals (a failure even if it works)

- A swap that silently changes what the model sees for a stable tool, or that invalidates a standing approval rule, a `toolPolicy` entry or a skill's `allowedTools` by renaming a tool.
- A fallback: provider A is down so calls quietly go to B. Every miss is a visible error.
- A lowest-common-denominator interface that stops the Docker provider from offering a live screen, or stops a remote memory service because the interface is synchronous.
- One provider's quirk in the shared interface (Docker container names, OptMem block ids, Anthropic's `web_search_20260209` shape) where another provider has to fake it.
- Core files growing feature code. The hooks cleanliness test keeps passing, extended to `slots.ts`.
- Secrets (API keys, ntfy topics) in the capabilities API, the renderer, or the model context.

## Design

### Vocabulary

- **Slot:** a named capability with a TS interface, e.g. `sandbox`.
- **Provider / provision:** a plugin's implementation of a slot, `{slot, id, label, impl, status?}`. A plugin may provide several slots (the `computer` plugin provides `sandbox:docker` and `browser:box`) and several providers of one slot (`web` provides `search:model` and `search:brave`).
- **Consumer:** the plugin that owns the slot's stable tools, context, guide and routes, and calls `ctx.slots.get(slot, { agent })` on every use. It declares `consumes: ['sandbox']`.
- **Extra tools:** tools on a *provider plugin's* own manifest. They join a turn only while that plugin is the active provider for a slot an enabled consumer uses.

### Core: `packages/server/src/slots.ts`

```ts
import type { Agent, BoxState, MemoryLine, ProviderId } from '@boathouse/protocol'
import type { ToolParam } from './claude.js'
import type { Ctx } from './ctx.js'
import type { PluginStatus } from './plugins/types.js'

export type SlotId = 'sandbox' | 'browser' | 'memory' | 'search' | 'transcriber' | 'notify' | 'credential-store' | 'local-exec' | 'secure-approval' | 'audio-capture'   // mirrored in protocol as SLOT_IDS
/** Where a slot's implementation runs: in the server process; on the owner's machine through the daemon; or in the client the owner is using right now. */
export type Side = 'server' | 'agent' | 'client'
export type Platform = 'darwin' | 'win32' | 'linux' | 'web' | 'telegram'    // device and client platforms; `web`/`telegram` reserved for the mobile roadmap
export const SLOTS: Record<SlotId, { label: string; side: Side }> = {
  sandbox: { label: "Bot's computer", side: 'server' }, browser: { label: 'Browser', side: 'server' }, memory: { label: 'Memory', side: 'server' },
  search: { label: 'Web search', side: 'server' }, transcriber: { label: 'Transcription', side: 'server' }, notify: { label: 'Phone notifications', side: 'server' },
  'credential-store': { label: 'Secret storage', side: 'server' },
  'local-exec': { label: "Owner's computer", side: 'agent' }, 'secure-approval': { label: 'Approval confirmation', side: 'client' }, 'audio-capture': { label: 'Meeting audio', side: 'client' },
}

export interface SlotImpl {
  sandbox: Sandbox; browser: Browser; memory: MemoryStore; search: SearchProvider; transcriber: Transcriber; notify: Notifier
  'credential-store': CredentialStore; 'local-exec': LocalExec; 'secure-approval': SecureApproval; 'audio-capture': undefined   // audio-capture runs entirely in the client; the server only arbitrates
}

export interface Provision<S extends SlotId = SlotId> {
  slot: S
  /** Unique within the slot: `[a-z0-9-]{1,40}`. */
  id: string
  label: string
  description?: string
  /** Agent and client slots: the device or client platforms this provider runs on; absent = any. Server slots: must be absent (OS limits go in `status`). */
  platforms?: Platform[]
  impl: SlotImpl[S]
  /** Cheap config check (key present, image name set, `process.platform`), never a liveness probe. Default: the owning plugin's own `status` hook. */
  status?(ctx: Ctx): PluginStatus
}

/** What the registry resolves against. */
export interface Where { agent?: Agent; client?: Platform }

export class SlotError extends Error {
  constructor(public slot: SlotId, public provider: string, reason: string) {
    super(`${SLOTS[slot].label} provider "${provider}" is not available: ${reason}. Choose another in Settings › Capabilities.`)
  }
}

/** `ctx.slots`. Knows nothing about any particular slot beyond the interface names. */
export class Slots {
  constructor(private ctx: Ctx, private defaults: Record<SlotId, string | 'auto'>) {}
  /** Every provision of a slot across registered plugins, with its plugin id. */
  providers(slot: SlotId): { pluginId: string; p: Provision }[]
  /** Can this provision run here? server: always. agent: an online daemon whose platform is in `platforms` (absent = any daemon). client: `w.client` is in `platforms` (absent = any client). */
  available(slot: SlotId, p: Provision, w: Where): boolean
  /** Chosen provider id: Bot override, else Settings.capabilities, else the slot default (`'auto'` for native slots). Never consults readiness. */
  chosen(slot: SlotId, agent?: Agent): string | 'auto'
  /** `chosen`, with `'auto'` resolved to the single most specific available provider (explicit `platforms` beat none). None → undefined; a tie → undefined with reason 'choose one'. */
  resolve(slot: SlotId, w: Where): { id: string; pluginId: string; p: Provision } | { id?: undefined; reason: string }
  /** Readiness of the resolved provider: nothing resolves → `needs_connection` "Not available on this platform" (or the tie reason); missing plugin → error "not installed"; else the provision's status (or its plugin's own `status` hook). */
  status(slot: SlotId, w?: Where): PluginStatus & { provider?: string }
  /** The implementation, or throws SlotError. Sync: providers are constructed objects. */
  get<S extends SlotId>(slot: S, w?: Where): SlotImpl[S]
  /** Plugin ids of the ready resolved providers for these slots (used by the registry to bring extra tools into a turn). */
  providerPlugins(slots: SlotId[], agent: Agent): string[]
}
```

- `defaults` come from `plugins/builtin.ts`: `export const SLOT_DEFAULTS: Record<SlotId, string | 'auto'> = { sandbox: 'docker', browser: 'box', memory: 'optmem', search: 'model', transcriber: 'openai', notify: 'ntfy', 'credential-store': 'file', 'local-exec': 'auto', 'secure-approval': 'auto', 'audio-capture': 'auto' }`. Same precedent as `LEGACY_PLUGINS` living there. `createCtx({ slotDefaults? })` overrides for tests.
- `get` is called on every use, never cached by a consumer across turns. A mid-turn swap takes effect at the next call; the extra tools in the current snapshot stay until the next turn (a mid-turn swap is an owner action and the worst case is a clear "unknown tool" error on an extra tool).
- Provisions are code, so only built-in plugins provide. Runtime `mcp:*` manifests cannot.
- Two plugins providing the same `(slot, id)` throw at startup naming both, like duplicate tables. A server-slot provision with `platforms` also throws at startup.

### Platforms and sides

Three places code can run, and the registry resolves each slot against the right one:

- **`server`** slots run in the server process, wherever it is (this Mac, or a Linux host over Tailscale). OS limits are the provider's `status` ("Keychain storage needs the server to run on macOS"), so no new type is needed for them.
- **`agent`** slots run on the owner's machine through the daemon, whichever client the owner is using. Availability = an online daemon whose platform matches. `UcHelloRequest` gains `platform: Platform` (the daemon's `process.platform`) and `Machine` carries it; the registry reads `ctx.bridge.listMachines()`.
- **`client`** slots run in the client that is making the request: the Electron app on a Mac, later a Windows or Linux app, a phone's browser, a Telegram bot. Every renderer request carries `X-Boathouse-Client: darwin | win32 | linux` (from `process.platform` in the preload); the mobile web UI sends `web`, a Telegram channel `telegram`. Routes that use client slots pass `{ client }` into `Where`; a turn with no client (a routine resolving nothing) has none, and client slots simply do not resolve there.

**`auto` resolution** is the rule for native slots: the single most specific available provider wins (a provider naming the platform beats one that accepts any). It is deterministic and shown in the UI ("Auto: Touch ID on this Mac, password elsewhere"), so following the owner from the Mac to the phone is not a silent swap; the approval card itself names the method. A tie (two providers naming the same platform) resolves to nothing with the hint "Choose one in Settings › Capabilities", never to a guess.

**"Not available on this platform."** When nothing resolves, `status` is `needs_connection` with that hint (plus what would make it available: "connect your Mac", "use the desktop app"). The consumer plugin's derived status carries it, so its tools and routes are off and its Apps card says why. Nothing throws at boot and nothing is half-registered.

### Native slots

**local-exec** (the `mac` plugin's `host_*` tools; today Mac-only through the daemon's `zsh -lc`):

```ts
export interface LocalExec {
  /** For the context line and approval detail: "zsh on macOS", "PowerShell on Windows". */
  shell: { id: 'zsh' | 'bash' | 'powershell'; label: string; pathHint: string }
  exec(cmd: string, o: { cwd?: string; timeoutSec: number; signal: AbortSignal; authorizedBy: AuthorizedBy; onChunk?: (s: string) => void }): Promise<{ output: string; exitCode: number | string }>
  read(path: string, authorizedBy: AuthorizedBy): Promise<string>
  ls(path: string, authorizedBy: AuthorizedBy): Promise<DirEntry[]>
  write(path: string, content: string, authorizedBy: AuthorizedBy): Promise<void>
}
```
Providers, all in the `mac` plugin, all thin proxies over the existing bridge frames: `zsh` (`platforms: ['darwin']`, today's behaviour), `bash` (`['linux']`), `powershell` (`['win32']`). The `exec` frame gains `shell: 'zsh' | 'bash' | 'powershell'` and the daemon refuses a shell it does not have; path rules (`localRoot`, `decide()`) stay in the daemon where the filesystem is. The stable tools keep their names and schemas; the one line that differs ("The owner's computer is a Mac; host_shell runs zsh -lc. Paths look like /Users/…") is the `mac` plugin's `context` hook reading `shell` from the resolved provider, and the `host_shell` description loses the words "zsh -lc". The `mac` plugin becomes "Your computer" in the catalog; its id stays `mac` (renaming ids churns `agent.plugins`).

**credential-store** (where the server keeps secrets at rest; today a 0600 `secrets.key` file):

```ts
export interface CredentialStore {
  get(name: string): Promise<string | undefined>
  set(name: string, value: string): Promise<void>
  del(name: string): Promise<void>
}
```
`secrets.ts` keeps `seal`/`open` and reads its master key through `ctx.slots.get('credential-store').get('boathouse.master')`, creating it on first use. Providers: `file` (default, today's file; any OS), `keychain` (`status` requires `process.platform === 'darwin'`; `security` CLI), `dpapi` (win32), `libsecret` (linux). Only `file` is built here; the others are listed so their status hooks and labels are agreed. Switching the store does not move the key: Settings shows "Switch secret storage? Existing secrets stay sealed with the key in <current>. Re-enter API keys and reconnect accounts after switching." The desktop's own local secret (the remote-server token) stays in Electron `safeStorage`, which already handles OS variance; not a slot.

**secure-approval** (the vault spec's `strength` and proof; today Touch ID through Electron main):

```ts
export interface SecureApproval {
  /** Something the client must satisfy: a nonce to attest with Touch ID/Hello, a WebAuthn challenge, or a password prompt. */
  challenge(approvalId: string): Promise<{ method: string; nonce: string; expiresAt: number }>
  /** The server-side check of what the client sent back. */
  verify(approvalId: string, proof: Record<string, unknown>): Promise<boolean>
}
```
Server-side verifiers, each with a client counterpart: `touchid` (`platforms: ['darwin']`, the Electron app attests the nonce with a key enrolled at pairing, as the vault spec defines), `hello` (`['win32']`, same shape over Windows Hello), `password` (any client; a password the owner sets once, hashed server-side; the universal fallback and the only method a phone or Telegram client has until `webauthn` (`['web']`) exists). `auto` picks `touchid` on a Mac client and `password` on the web, which is what the owner would expect. Only the interface, the contract factory and the `auto` rule are built here; providers land with the vault build.

**audio-capture** (the meetings spec's `SystemAudioSource`; runs in the client, so the server holds no `impl`):

```ts
// packages/protocol (shared with the renderer)
export interface AudioCapture {
  probe(): Promise<'available' | 'unavailable'>
  start(o: { micDeviceId?: string }): Promise<{ me: MediaStreamTrack; them?: MediaStreamTrack }>
  stop(): Promise<void>
}
```
Provider declarations live on the server's `meetings` manifest (so Settings, status and `auto` work), with `impl: undefined`; the implementations live in the desktop renderer/main under the same ids, and the renderer asks `GET /api/capabilities` which one it should run: `sck` (`['darwin']`, a Swift ScreenCaptureKit helper spawned by Electron main streaming PCM over IPC, meetings option D), `loopback` (`['win32']`, Electron `setDisplayMediaRequestHandler` audio loopback, option A), `pipewire` (`['linux']`), `device` (`['darwin','win32','linux']`, a virtual input device the owner picked, option B), `mic` (any client, mic only, option C). `auto` prefers the OS-native one, then `device`, then `mic`; a web client resolves to `mic`. The meetings spec's probe order becomes this resolution, and its "owner decision 1" (build the Swift helper) becomes "build the `sck` provider".

### Today's Mac-only code and where it lands

| Code | Today | Becomes |
|---|---|---|
| `packages/daemon` executor (`zsh -lc`, `localRoot`, `decide`) | assumes macOS | `local-exec:zsh` on the server side; the daemon reports `platform` and runs the shell the frame names; Windows/Linux daemons add `powershell`/`bash` |
| daemon `chrome.ts` (sqlite3, `security find-generic-password`, Chrome paths) | darwin only | stays chrome-import's daemon code; the plugin's `status` reads the connected daemon's `capabilities.chrome` and platform, "Not available on this platform" elsewhere (one implementation, so no slot) |
| daemon `imsg.ts` (iMessage sqlite, osascript) | darwin only | same pattern as chrome-import: `status` by daemon capability, no slot |
| desktop `say`, `globalShortcut`, `openMicSettings` | darwin paths | desktop-local; the voice spec already hides the local TTS engine off macOS; not a slot |
| vault Touch ID (Electron `systemPreferences.promptTouchID`) | planned, darwin | `secure-approval:touchid` client counterpart |
| meetings `SystemAudioSource` probe A/B/C | planned, renderer | `audio-capture` providers |
| `secrets.ts` key file | any OS | `credential-store:file` |
| `box.ts` Docker | any OS with Docker | `sandbox:docker` (server side; `status` says "Docker is not installed" from the existing ENOENT path) |

### Roadmap fit (no core changes needed)

- **Windows and Linux builds:** a daemon for that OS reports its `platform` and gains `powershell`/`bash`; the desktop app adds the `hello`/`loopback`/`pipewire` client counterparts; `dpapi`/`libsecret` are server providers when the server runs there. All are `provides` entries on existing plugins.
- **Mobile web client:** served by the server, sends `X-Boathouse-Client: web`. Server slots work as they do; agent slots work when the Mac daemon is online; client slots resolve to `password` and `mic`. The capabilities API already tells it what to run.
- **Telegram channel:** a client with platform `telegram`; approvals resolve to `password` (or a one-time code provider later, `platforms: ['telegram']`). It never needs a daemon or a sandbox change.

### Slot interfaces

Each interface is the smallest thing its consumers call today plus what the batch-2 specs need. Optional members mark things a provider may lack; consumers handle absence explicitly and visibly.

**sandbox** (today's `Box`, plus the live-view additions as an optional `display`):

```ts
export interface ExecOpts { timeoutSec?: number; signal?: AbortSignal; onChunk?: (s: string) => void }
export interface ExecResult { output: string; exitCode: number | null }
export interface Sandbox {
  state(agentId: string): Promise<BoxState>                    // 'running' | 'stopped' | 'absent' | 'unavailable'
  /** Short human label for the UI (Docker: the container name). */
  label(agentId: string): string
  exec(agentId: string, command: string, o?: ExecOpts): Promise<ExecResult>
  readFile(agentId: string, path: string): Promise<string>
  writeFile(agentId: string, path: string, content: string): Promise<void>
  list(agentId: string, path: string): Promise<string>
  reset(agentId: string): Promise<void>
  /** Present when this kind of sandbox can have a screen; `ensure` says whether this one does right now. */
  display?: SandboxDisplay
}
export interface SandboxDisplay {
  size: { width: number; height: number }                       // Docker: 1280x800
  ensure(agentId: string): Promise<'ready' | 'unavailable'>
  screenshot(agentId: string, o?: { maxWidth?: number }): Promise<{ jpegBase64: string; width: number; height: number }>
  input(agentId: string, a: DisplayAction): Promise<void>       // DisplayAction as in the live-view spec
  view(agentId: string): Promise<DisplayView>
}
export type DisplayView =
  | { kind: 'rfb'; open(): Promise<DisplayStream> }             // raw RFB byte pipe; the server proxies it over ws (live-view)
  | { kind: 'url'; url: string; control?: boolean }             // a provider-hosted live view, shown in a sandboxed iframe; view-only unless `control`
export interface DisplayStream { send(b: Buffer): void; onData(cb: (b: Buffer) => void): void; onClose(cb: () => void): void; close(): void }
```

How live view fits: the live-view spec's `display()`, `screenshot()`, `input()` map one-to-one onto `SandboxDisplay`; `openDisplaySocket()` becomes `view()` returning `{kind:'rfb', open}`; `browserCdp()` moves to the browser slot. The ws proxy, RFB filter and Screen card stay as designed; the Screen card gains one branch: `kind:'url'` renders an iframe instead of noVNC. The `computer` tool codes against `sandbox.display` and is hidden (status hint "This sandbox has no screen") when the active sandbox has no `display`.

**browser** (what chrome-import and live-view's `BoxBrowser` need, with CDP as the lingua franca every Chromium target speaks):

```ts
export interface CdpClient { send(method: string, params?: object): Promise<unknown>; close(): void }
export interface Browser {
  /** Start the Bot's browser if needed (idempotent). Where it runs is the provider's business. */
  ensure(agentId: string): Promise<'ready' | 'unavailable'>
  cdp(agentId: string): Promise<CdpClient | null>               // null = not running
  onStart(agentId: string, cb: () => void): () => void
  /** Where the owner can watch it, if anywhere. The box provider returns the sandbox display's view. */
  view?(agentId: string): Promise<DisplayView | null>
}
```

How browser relates to sandbox:
- `browser:box` (default, in the `computer` plugin): Chromium inside the Bot's sandbox. It needs `sandbox.display` and `exec` (it runs `box-browser` and pipes CDP through `exec`, exactly as live-view describes). The owner watches it through the sandbox display; the model acts on it through `computer` (screen) or, later, `browser_*` (CDP). Its `ensure` returns `'unavailable'` when the sandbox has no display image, and chrome-import then gets its `no_browser` 409 as before.
- A cloud browser (later): CDP over wss, `view()` is the provider's URL. It is not on the sandbox screen, so the `computer` tool does not see it; the model uses `browser_*`.
- The owner's Chrome (later): a Chrome profile launched by the daemon with a loopback debugging port and proxied over the bridge. The owner's real profile is never driven; chrome-import copies logins instead. Reaching it needs new bridge frames, which is that provider's spec.

Reserved tool names, so the follow-up browser-tools spec and the vault spec do not drift: `browser_navigate {url}` (`outboundWhenTainted`, untrusted), `browser_read {}` (untrusted), `browser_act {action, selector?, x?, y?, text?}` (surface `computer`), `browser_screenshot {}` (untrusted). Owned by the `computer` consumer.

**memory** (OptMem's tools split into stable and provider-specific; two scopes, as on branch `ui/shared-memory`):

Memory has two scopes. `bot`: one Bot's own memory, as today. `owner`: one shared layer of facts about the owner, inferred from chats by any Bot and readable by every Bot; it replaces the old "About you" settings profile. Every provider must store both; a provider that cannot keep them apart is not a memory provider.

```ts
export type MemoryScope = 'bot' | 'owner'           // in protocol; MemoryLine gains `scope`
export interface MemoryStore {
  /** Returns the model-facing result text (OptMem: "Saved as #12." plus a nap request when one is due). `agentId` is the writer; for `owner` scope it is attribution only. */
  note(agentId: string, text: string, o?: { scope?: MemoryScope; source?: string; at?: number }): Promise<string>   // default 'bot'
  /** Default: both scopes, owner lines marked as such. */
  recall(agentId: string, query: string, o?: { scope?: MemoryScope }): Promise<string>
  /** The context block for a turn, or undefined: the shared owner layer plus this Bot's own memory, laid out as the provider sees fit. `has` tells the provider which tools the turn has (OptMem adds the nap request only when `memory_nap` is present). */
  wake(agentId: string, has: (tool: string) => boolean): Promise<string | undefined>
  list(o?: { agentId?: string; scope?: MemoryScope }): Promise<MemoryLine[]>
  remove(id: string): Promise<boolean>
  purgeSource(source: string): Promise<number>      // both scopes
  /** `bot` scope only. Owner-scope lines a deleted Bot wrote are the owner's and stay. */
  onAgentDelete(agentId: string): Promise<void>
}
```

Stable tools, owned by the `memory` consumer: `memory_note {text, scope?}` (hot, `parentOnly`; `scope` enum `bot | owner`, default `bot`, described as "owner: a lasting fact about the owner themselves, shared with every Bot") and `memory_recall {query, scope?}` (hot, `parentOnly`). OptMem's `memory_nap {range, text}`, `memory_zoom {range}`, `memory_forget {range}` are extra tools on the `optmem` provider plugin (OptMem keeps one log and tree per `(scope, agent)` with the owner layer keyed as `(owner, '')`; nap/zoom/forget take the scope from the block id prefix exactly as that branch defines it). Everything async so a hosted memory service is a legal provider; OptMem wraps its synchronous SQLite calls.

**Shared-scope safety rule.** An owner-scope write is accepted only from a clean, owner-initiated turn: `turn.source === 'user'`, `turn.tainted === false`, and not a subagent (`isChild === false`; the tools are `parentOnly` anyway). The rule lives in the consumer's `memory_note` (it is turn state the provider cannot see) and is the same for every provider: the tool returns "Shared memory can only be written from a normal chat with the owner, before reading untrusted content. Note it as your own memory instead, or ask the owner to repeat it in a fresh chat." and the provider is never called. Routine, heartbeat, task and webhook turns, tainted turns and subagents therefore cannot write to the owner layer, so a web page or an email cannot plant a "fact about the owner" that every Bot then trusts. Reads of the owner layer are allowed in any turn that has `memory_recall`.

Schema changes in this spec, both in task 4: `memory_recall`'s property is renamed from `regex` to `query` ("Words or a regular expression to search your memories for"; OptMem still treats it as a case-insensitive regex, and keeping `regex` would force a semantic provider to lie, owner decision 1), and both stable tools gain the optional `scope`.

**search** (model-side built-ins and local search are both real; neither is forced to fake the other):

```ts
export interface SearchProvider {
  /** Model-side: the server tools to send when the turn's model provider has a built-in (Anthropic web_search/web_fetch, OpenAI web_search). Empty or absent: none. */
  serverTools?(modelProvider: ProviderId): ToolParam[]
  /** Local search run by the server. Absent when the provider is model-side only. */
  search?(query: string, o: { signal?: AbortSignal }): Promise<string>
}
```
A provider implements at least one. Stable tools, owned by `web`: `web_search {query}` and `web_fetch {url}`, both `untrusted`, local ones `outboundWhenTainted`. Per turn, `web` asks the active provider: `st = serverTools?.(modelProvider) ?? []`; if `st` names `web_search`, send `st` (plus local `web_fetch` when `st` lacks it); else if `search` exists, send local `web_search` delegating to it; else no search tool and the guide says so, as today. Local `web_fetch` (SSRF-guarded `fetchPage`) always exists; it is not part of the slot (a page-reader slot is a later decision, see Left out).

Providers in `web`: `model` (default: Anthropic → both server tools; OpenAI → built-in `web_search`; otherwise local Brave search when `BRAVE_API_KEY` is set. That is today's `forProvider` logic moved into one object; label "Model's own search, Brave fallback") and `brave` (local Brave on every model; `needs_connection` without the key). Nothing changes for any Bot today.

**transcriber** (from the meetings spec, unchanged):

```ts
export interface Transcriber {
  transcribe(audio: { bytes: Buffer; mime: string }, o?: { prompt?: string; language?: string }): Promise<{ text: string }>
}
```
Consumers: `voice` (`POST /api/voice/transcribe`) and `meetings` (chunks). First provider `transcriber:openai`, provided by the `voice` plugin where the OpenAI code already lives per its spec.

**notify** (from the triggers spec):

```ts
export interface Notifier {
  push(n: { title?: string; message: string; urgent?: boolean }): Promise<void>
}
```
Consumer: the `notify` plugin, which owns the stable `notify {title?, message, urgent?}` tool (surface `outbound`) and the direct path `routine_report {notify: true}` uses. First provider `notify:ntfy` in the same plugin; Pushover and Telegram become providers later. `notify_config` loses its `provider` field (the slot setting is the provider).

### Manifest and registry changes (`plugins/types.ts`, `plugins/registry.ts`)

```ts
// PluginManifest additions
provides?: Provision[]
consumes?: SlotId[]
// hook return types widened so remote providers are legal consumers' backends
purgeSource?(ctx: Ctx, sourcePluginId: string): number | Promise<number>
onAgentDelete?(ctx: Ctx, agentId: string): void | Promise<void>
context?(ctx: Ctx, agent: Agent, has: (tool: string) => boolean): string | undefined | Promise<string | undefined>
```
`PluginManifestDto` gets `provides?: {slot, id, label}[]` and `consumes?: SlotId[]` (no `impl`).

Registry:
- `status(m)`: the plugin's own `status` hook first; if ready and `m.consumes`, for each slot `ctx.slots.status(slot)` (global: no Bot, no client; agent slots see the online daemons) not ready → `{ state: 'needs_connection', hint: '<slot label>: <provider label> — <hint or error>' }` or `'<slot label>: Not available on this platform'`. So a consumer whose provider is not configured, or whose native piece has no connected device, offers no tools and the Apps card says why. Client slots are never consulted here (they depend on the request); their consumers check `status(slot, {client})` in their routes. Provision `status` fallback is the owning plugin's **own** `status` hook, not this derived one, so a plugin that both provides and consumes cannot recurse.
- `activeFor(agent)`: today's enabled-and-ready list, then append `ctx.slots.providerPlugins(union of their consumes, agent)` not already present. A provider plugin's `tools`, `hot`, `guide`, `untrusted` and tool-level `parentOnly`/`surface` then flow through `buildSnapshot` and `buildSystem` unchanged. The owner of an extra tool is the provider plugin id (policy default `allow` unless it declares `connection`; taint source is the provider id).
- `purgeSource` and agent delete `await` the widened hooks.
- `buildSystem` becomes async: `context` results are awaited in manifest order; a rejected one is logged and skipped as today. The two callers in `loop.ts` already run inside async functions.

### Settings, Bot override and routes

Protocol:
```ts
export const SLOT_IDS = ['sandbox', 'browser', 'memory', 'search', 'transcriber', 'notify'] as const
export type SlotId = (typeof SLOT_IDS)[number]
Settings.capabilities: Partial<Record<SlotId, string>>         // slot → provider id; missing = default
Agent.capabilities?: Partial<Record<SlotId, string>>           // per-Bot override; also in AgentInput
export interface CapabilitySlot {
  id: SlotId; label: string; side: Side; default: string | 'auto'
  global: string | 'auto'                                      // the setting
  resolved?: string                                            // what `auto` (or the setting) resolves to for this request's client and the online daemons; absent = not available
  reason?: string                                              // "Not available on this platform", "Choose one"
  overrides: Record<string, string>                            // agentId → provider id
  providers: { id: string; label: string; description?: string; pluginId: string; platforms?: Platform[]; available: boolean; state: PluginState; error?: string; hint?: string }[]
}
BoxResponse { state: BoxState; provider: string; label: string }   // `containerName` renamed; RightPane updated
AppRow.engines?: { slot: SlotId; provider: string; label: string }[] // for consumer apps: "Engine: OptMem"
```
`settings.ts` zod: `capabilities: z.record(z.enum(SLOT_IDS), z.string().regex(/^[a-z0-9-]{1,40}$/))`, merged like `toolPolicy` (the route rewrites the whole map). `http.ts` `agentPatch` accepts `capabilities`.

Routes (core, `slots.ts` exports `slotRoutes(app, ctx)` mounted next to `appRoutes`):
- `GET /api/capabilities` → `CapabilitySlot[]`, resolved for the requesting client (`X-Boathouse-Client`) and the online daemons. The desktop renderer uses it for Settings; the meetings renderer uses `audio-capture.resolved` to pick what to run.
- `PUT /api/capabilities/:slot {provider: string | 'auto' | null, agentId?: string}`. `null` clears (the override, or the global back to default). A named provider must exist and be ready **and available** for the requesting client/online daemons, else 400 with the status hint ("Brave Search needs BRAVE_API_KEY on the server", "Touch ID is only available from the Mac app"). Writes `Settings.capabilities` or `agent.capabilities`, audits `capability_set {slot, provider, agentId?}`, returns the slot row. Takes effect at the next turn boundary, like enabling a plugin.
- Daemon hello: `UcHelloRequest.platform`, stored on `Machine`; an old daemon without it is treated as `darwin` (the only daemon that exists today).
- Client header: `X-Boathouse-Client`, set in `renderer/src/api.ts` and `lib/sse.ts` from the preload's `environment.platform`; a missing header means an unknown client and client slots do not resolve.

Desktop:
- **Settings › Capabilities** (Advanced only, after Providers): one row per slot: label, a select of providers with a state pill (Ready / Needs setup / Error / Not installed / Not on this platform), the provider description under it; native slots list "Auto (<resolved label>)" first and grey out providers whose `available` is false with their platforms ("Windows app"). For `memory` a confirm on change: "Switch memory to <X>? Existing memories stay in <Y> and come back if you switch back. Nothing is copied. Export first from Apps › Memory if you want to move them." For `credential-store` the confirm from its section.
- **Bot editor** (Advanced): a "Capabilities" disclosure with per-slot "Use default (<provider>)" or a provider.
- **Apps › <consumer> detail**: one line "Engine: <label> · Change in Settings" per consumed slot (from `AppRow.engines`). The active provider's extra tools are listed in that app's tool list with their policy controls (`apps.ts` `row()` appends them; `PUT /api/apps/:id/tools/:tool` accepts a tool from the active provider of a consumed slot).
- RightPane Computer tab reads `BoxResponse.provider`/`label`.

### Approvals, taint and policy through stable tools

- Surfaces (`box_shell`, `computer`, `outbound`, `writes`), `untrusted`, `outboundWhenTainted`, `parentOnly` and `hot` live on the consumer's `ToolDef`s and manifest. A provider never defines them for a stable tool, so a swap leaves the `tool_call` entries, approval cards, "Always allow" rules (keyed by surface), `Settings.toolPolicy` (keyed by tool name) and skills' `allowedTools` valid.
- Extra tools carry their own surface/untrusted on the provider manifest through the existing fields. OptMem's extras have none (they only edit the Bot's own summaries).
- Taint sources: a stable tool's source is the consumer id (as today: `web`, `computer`); an extra tool's is the provider id. `purgeSource` runs against both consumers and providers, since both are plugins.
- Outbound: the `notify` tool is outbound on the consumer; `Notifier.push` is the raw send and is reachable only through that tool or the `routine_report` internal path the triggers spec defines.

### Per-Bot override and prompt caching

The stable product prompt and the per-Bot persona block do not mention providers. Swapping changes a Bot's requests in exactly two ways: the extra tools in the snapshot (memory: nap/zoom/forget appear or vanish) and the provider-generated context block (memory wake). Both are already per-Bot and change at turn boundaries only (`snapshotFor` is called once per turn and keyed by the params JSON). So a swap costs one cache miss on the next turn, the same as toggling a plugin, and a per-Bot override costs nothing beyond that Bot's own prefix, which is per-Bot anyway. Nothing is swapped mid-turn by the registry: a running turn keeps its snapshot.

### Fail closed

- `ctx.slots.get` throws `SlotError` when the chosen provider's plugin is missing or its status is not ready. Tools let it propagate: `runTool` turns it into a tool error the model reads ("Memory provider "mem0" is not available: no API key. Choose another in Settings › Capabilities."). Routes map it to `503 {error:'provider_unavailable', message}`.
- The registry never substitutes. The only way to run on another provider is the owner changing the setting; `PUT` refuses a provider that is not ready, so the only path to an unavailable choice is a provider breaking later (key removed, plugin deleted), and then every use says so and `GET /api/capabilities` shows the state.
- Consumer `status` delegating to the global provider's status means a misconfigured default removes the consumer's tools from every Bot that has no override, which is the visible, fail-closed outcome. A per-Bot override is not reflected in `status` (it has no Bot); that Bot's calls fail with the `SlotError` instead. Documented, not engineered around.

### Memory data on swap

Each provider owns its store (OptMem: `mem_log`/`mem_tree` tables declared by the `optmem` plugin). Swapping leaves data where it is, in both scopes. Owner-driven move, on the `memory` consumer:
- `GET /api/memories/export?agentId=&scope=` → `text/plain` JSON lines `{scope, agentId, text, createdAt, source?}` from the active provider's `list` (no filter = everything, both scopes).
- `POST /api/memories/import` (JSON lines, 5 MB cap) → `note(agentId, text, {scope, source, at: createdAt})` per line on the active provider; returns `{imported}`. No dedupe; the owner runs it once. Import is an owner route, so the shared-scope safety rule (a turn rule) does not apply; the owner is moving their own data.
Apps › Memory detail shows Export and Import buttons next to the Engine line. The Settings confirm (above) says this.

### The model layer is not a slot

`providers/` (Anthropic, OpenAI, Fireworks behind `ClaudeClient` and the router) stays as it is. It differs from a slot on every axis: it is chosen per turn by the model id prefix, not one-active-globally; it has no model-facing tools to keep stable (it *is* the model); and it already has its own settings, keys, pricing and fakes. Slot providers may read provider keys (`resolveKey(ctx, 'openai')` for the transcriber) as the voice spec's seam does. The `search` slot touches the model layer only through `serverTools(modelProvider)`, which is why that method exists.

### Migration of existing code, zero behaviour change

- **Sandbox.** `packages/server/src/box.ts` → `plugins/computer/docker.ts` (`createDockerBox`, `HARDENING_FLAGS`, `BOX_IDLE_MS`, `boxName`, `DockerFn` unchanged; the `Box` type becomes `Sandbox` from `slots.ts`, `label = boxName`). `tools/box.ts` → `plugins/computer/tools.ts`, every `c.ctx.box` → `c.ctx.slots.get('sandbox', { agent: c.t.agent })`. The `computer` manifest gains `consumes: ['sandbox', 'browser']`, `provides: [{slot:'sandbox', id:'docker', label:'Docker (local)', impl: createDockerBox(cfg.boxImage)}, {slot:'browser', id:'box', label:"Chromium in the Bot's computer", impl: boxBrowser}]` (the browser provision is a stub returning `'unavailable'`/`null` until live-view lands), `onAgentDelete: (ctx, id) => docker.reset(id)` (replaces the `ctx.box.reset` line in the agent delete route), and `routes` for `GET /api/agents/:id/box` and `POST /api/agents/:id/box/reset` (moved from `http.ts`, same paths, `BoxResponse` with `provider`/`label`). `ctx.ts` drops `box` and `createDockerBox`; `createCtx({box})` is replaced by `createCtx({slotDefaults})` and `makeCtx` registers a hidden `fakebox` plugin providing `sandbox:fake` with the existing `FakeBox` (plus `label`). `config.ts` `boxImage` stays; the `computer` plugin reads it.
- **Memory.** New `plugins/optmem/` holds `optmem.ts` (moved, class unchanged), the `mem_log`/`mem_tree` schema, the legacy `memories` collection and `migrateMemory`'s import half, the `memory_nap`/`memory_zoom`/`memory_forget` tools, and a guide line for them. `plugins/memory/` keeps `memory_note`, `memory_recall`, the stable guide line, `context` (`await provider.wake(agent.id, has)` when `has('memory_recall')`), `/api/memories` plus export/import, and `migrate`'s "give every Bot the memory plugin" half. `optmem` manifest: `hidden: true`, `suggestable: false`, `defaultEnabled: false` (never in `agent.plugins`), `provides: [{slot:'memory', id:'optmem', label:'OptMem (local)', impl}]`. Tool result texts are unchanged. The guide text is now two lines (stable + OptMem) instead of one; that is the one prompt-byte change and the hooks test's `MEM_LINE` is updated with it.
- **Web.** `plugins/web/index.ts` keeps the tools and guide, gains `consumes: ['search']` and `provides: [model, brave]`; `forProvider` is rewritten to the per-turn rule above. `tools.ts` unchanged. On an Anthropic model the request is byte-identical to today (golden test).
- `http.ts` loses every `box` reference; the cleanliness test adds `slots` to its file list and `box|Docker|docker` to the forbidden tokens for `ctx`, `http`, `snapshot`, `plugins/registry`.

## Tests

All `node:test` with fakes; no Docker, network or model.

- **Golden snapshot (written first, task 2).** For a Bot with `LEGACY_PLUGINS` on an Anthropic model and on a Fireworks model, serialize `buildSnapshot(...).params` and the `buildSystem` block texts to `snapshot.golden.json` before any move. Tasks 3 and 5 must leave it byte-identical. Task 4 updates it once, and the diff of that commit must be exactly the memory guide split and the `regex`→`query` property.
- **Registry (`slots.test.ts`).** `provides` with a duplicate `(slot, id)` throws naming both plugins; a server-slot provision with `platforms` throws; `chosen` precedence Bot → Settings → default; `status` reports `not installed` for an unknown id; `get` throws `SlotError` for a missing or `needs_connection` provider and never returns another provider; a consumer with a not-ready default provider is `needs_connection` with the slot hint and contributes no tools; a provider plugin's tools appear in `activeFor` only when a consumer of its slot is enabled for that Bot, and vanish when the slot is switched; two consumers of one slot bring the provider in once; async `context`/`purgeSource`/`onAgentDelete` are awaited in order and a rejection is logged and skipped.
- **Platforms.** With fake machines and a fake client header: an agent-slot provider is available only while a daemon of its platform is online and becomes "Not available on this platform" when it goes offline (consumer `needs_connection`, tools gone, nothing thrown); a client-slot provider resolves per request (`darwin` client → `touchid` fake, `web` client → `password` fake, no header → nothing); `auto` picks the platform-specific provider over an any-platform one and reports "Choose one" on a tie; `PUT` refuses a provider that is ready but unavailable for the requesting client; `GET /api/capabilities` marks `available` and `resolved` per provider; a daemon hello without `platform` reads as `darwin`; `mac` plugin: the `host_shell` description has no shell name, the `context` line names the resolved shell, the `exec` frame carries `shell: 'zsh'`, and the bridge test fixtures still match byte-for-byte apart from that field and `platform`.
- **Memory scopes (`memoryToolContract`, run by every provider's test).** Through the stable `memory_note` tool with the provider chosen: an owner-scope note from a clean user turn is stored and visible to a second Bot's `wake` and `recall`; the same call in a tainted turn, a routine/heartbeat/task turn, or a child turn returns the refusal text and the provider's owner-scope `list` is unchanged (asserted on the provider, not the tool); bot-scope notes from a tainted turn still store; `onAgentDelete` leaves the owner layer; `purgeSource` tombstones both scopes; export/import round-trips `scope`.
- **Routes.** `GET /api/capabilities` shape; `PUT` with an unknown or not-ready provider → 400 with the hint; global and per-Bot writes land in Settings and `agent.capabilities`; `null` clears; audit row; both routes 401 without the owner token.
- **Contract factories (`slots.contract.ts`).** `sandboxContract(name, make)`: exec returns output and exit code, non-zero exit is reported not thrown, `onChunk` sees output, `signal` aborts, `writeFile` then `readFile` round-trips and `list` shows the file, `reset` then `state` is `absent`, `label` is non-empty; when `display` exists: `ensure` is idempotent, `screenshot` honours `maxWidth`, `view` returns one of the two kinds. `memoryContract`: `note` returns text, `recall` finds it by a word, `wake` mentions it, `remove` hides it from `list` and `recall`, `purgeSource` drops only sourced lines, `note` with `at` keeps `createdAt`; scopes: an owner-scope line is in every Bot's `wake` and `recall` and a bot-scope line is in its own Bot's only, `list({scope})` filters, `onAgentDelete` empties the Bot's scope and leaves the owner layer, `recall(..., {scope:'owner'})` never returns a bot line. `memoryToolContract` (above) runs the consumer's safety rule against the provider. `searchContract`: at least one of `serverTools`/`search`; `search` rejects an empty query and honours abort; `serverTools` returns `[]` for an unknown model provider. `transcriberContract`: `{text}` string, empty audio → `''`. `notifyContract`: one send per call, rejects a message over 500 chars. `browserContract`: `ensure` idempotent, `cdp` null before start, `onStart` fires once and the unsubscribe stops it. `localExecContract`: `shell` is set, `exec` streams and reports the exit code, `read`/`write`/`ls` round-trip through a fake bridge, `authorizedBy` reaches the frame. `credentialStoreContract`: `set`/`get`/`del` round-trip, `get` of a missing name is undefined, values never appear in the fake's logs. `secureApprovalContract`: `challenge` returns a fresh nonce with an expiry, `verify` accepts the matching proof once and rejects a replay, a wrong nonce and an expired one. `audioCaptureContract` (renderer, pure): `probe` then `start` yields `me`, `stop` ends every track, a second `start` without `stop` is refused.
- **Default providers pass their factory.** `docker.test.ts` runs `sandboxContract` against `createDockerBox` with a fake `DockerFn` that keeps an in-memory file map for `cat`, `cat >` and `ls` (about 20 lines on today's `fakeDocker`), plus the existing hardening and idle tests moved as-is. `optmem.test.ts` runs `memoryContract` and `memoryToolContract` on a temp SQLite db plus the existing OptMem tests. `web.test.ts` runs `searchContract` on `model` (fake fetch, each model provider) and `brave`. `mac.test.ts` runs `localExecContract` on `zsh` with a fake bridge. `secrets.test.ts` runs `credentialStoreContract` on `file`.
- **Memory split.** `memory_note`/`memory_recall` route to the active provider; with a fake memory provider plugin chosen, nap/zoom/forget are absent from the snapshot, wake comes from the fake, `/api/memories?scope=` lists its lines; export then import on the fake round-trips `scope`, `text`, `createdAt` and `source`; a Bot overridden to a missing provider gets the `SlotError` text as the tool result and OptMem is not touched; the owner-layer block in `wake` is the same text for two Bots and each Bot's own block differs.
- **Web.** Anthropic turn: params identical to golden; OpenAI: built-in `web_search` plus local `web_fetch`; Fireworks: local `web_fetch`, plus `web_search` only with `BRAVE_API_KEY`; `brave` chosen: local `web_search` on an Anthropic model too; `brave` chosen without a key: `web` is `needs_connection` with the hint and no web tools are offered.
- **Sandbox.** `box_*` tools call the slot; `createCtx` has no `box`; deleting a Bot calls the Docker provider's `reset` through `onAgentDelete`; the box routes answer from the `computer` plugin with `provider: 'docker'` and `label: boathouse-box-<id>`; agent delete and `/box/reset` still work when the sandbox provider is a fake.
- **Catalog.** Provider-only plugins are absent from `/api/apps`; a consumer row has `engines` and lists the active provider's extra tools; `PUT /api/apps/memory/tools/memory_nap` sets policy for the OptMem extra; `notEnabled` never names a provider plugin.
- **Cleanliness.** Core files (`http`, `db`, `prompt`, `snapshot`, `ctx`, `plugins/registry`, `slots`) carry no `canvas|OptMem|mem_|wake|docker|Docker|box` beyond the generic `Sandbox` interface in `slots.ts` (the regex excludes `slots.ts` for `Sandbox`/`BoxState` names only).
- **Desktop (pure logic).** `lib/capabilities.ts`: provider state → pill and disabled mapping; "Use default (X)" label; the memory confirm text is shown only when the slot is `memory` and the provider changes.

Manual checklist (needs Docker): a Bot on defaults runs `box_shell`, notes and recalls a memory, searches the web, exactly as before; Settings › Capabilities shows Docker, Chromium in the Bot's computer, OptMem, Model's own search; switch search to Brave without a key → refused with the hint; add the key, switch → the next turn uses local `web_search`; switch back; Bot editor override shows "Use default (Docker)".

## Decided by Claude (owner may override)

- **The model layer stays separate**, for the reasons above.
- **Providers are plugins, and a consumer may host a default provider.** `computer` provides `docker` and `box`; `web` provides `model` and `brave`; `voice` will provide `openai`; `notify` will provide `ntfy`. OptMem is the exception and gets its own plugin because its provider carries model-facing extra tools that must leave with it.
- **Extra tools ride on the provider plugin's manifest** and join the turn through `activeFor`, so no new tool-list mechanism exists; `guide`, `hot`, `untrusted`, `parentOnly` all work as they do for any plugin.
- **CDP is the browser interface.** It is the protocol, not a provider's quirk; non-Chromium browsers are out of scope.
- **`display` is optional on `Sandbox`, `view` is a union of RFB pipe or URL.** This keeps the Docker screen and admits cloud live views without a second interface.
- **Memory interface is async** so a hosted memory service is a legal provider; `context` and the two cleanup hooks are widened to allow promises, and `buildSystem` becomes async.
- **`model` search keeps today's Brave fallback inside it**, so no Bot changes behaviour. `brave` is the explicit "always local" choice.
- **Consumer status follows the global provider**, per-Bot overrides fail per call.
- **No auto-migration of memories**; export/import is the move.
- **Slot defaults live in `plugins/builtin.ts`**, next to `BUILTIN` and `LEGACY_PLUGINS`.
- **Settings placement:** Settings › Capabilities (Advanced), with an Engine line on the Apps detail. There is no "Settings › Plugins"; Apps is its own page.
- **`BoxResponse.containerName` becomes `label`** (one renderer line), rather than carrying a Docker word for every provider.
- **`browser_*` names are reserved now**, built later.
- **Three sides, one `platforms` list.** `server` slots never declare platforms (OS limits are `status`), `agent` slots resolve against online daemons, `client` slots against the request's `X-Boathouse-Client`. A single field on the provision plus a `side` on the slot covers the Mac daemon, the Windows/Linux daemons, a phone browser and a Telegram bot without a second mechanism.
- **The daemon is the device agent.** Native pieces that must run on the owner's machine regardless of client (shell, files, later audio from the Mac) go through it; pieces that must run where the owner is looking (approval confirmation, recording from the device in hand) are client slots. Touch ID therefore stays an Electron-side client counterpart, not a daemon helper.
- **`auto` is a rule, not a fallback.** Most specific available provider, tie → choose. It is what makes a phone work without the owner reconfiguring anything, and the approval card and Settings both show what it resolved to.
- **The shared-scope safety rule lives in the consumer** and is tested against every provider through `memoryToolContract`, so a provider cannot be the thing that lets a tainted turn write a fact about the owner.
- **chrome-import and iMessage are not slots.** One implementation each; their `status` reads the connected daemon's platform and capabilities, which yields the same "Not available on this platform" outcome.
- **`password` is the universal secure-approval provider**, so no client is ever locked out of a strong approval.

## Depends on

- `swarm-integration` with the apps work merged (tool policy, `start`, `connection`, `secrets.ts`) and the providers work (`providers/`, `resolveKey`). This spec is built on that branch.
- Branch `ui/shared-memory` (`scope: 'bot' | 'owner'` on the OptMem store, `MemoryLine.scope`, the "About you" replacement) must be merged before task 4; the `optmem` provider is that store behind the interface.
- Nothing in live-view, chrome-import, voice, meetings, triggers or vault needs to exist first; each is edited to target slots (below) and builds on this.

## Edits to the batch-2 specs

Docs-only task 8 makes these edits; the builder of each spec then reads the edited version.

- **`2026-10-22-live-view-design.md`.** "`Box` interface additions (`box.ts`)" → "`SandboxDisplay` on the Docker provider (`plugins/computer/docker.ts` + `display.ts`)": `display()`→`display.ensure()`, `screenshot`/`input` unchanged, `openDisplaySocket()`→`display.view()` returning `{kind:'rfb', open}`, `browserCdp()`→the `browser:box` provision's `cdp()` in `plugins/computer/browser.ts`; `createDockerBox(image, {idleMs, docker, spawn})` keeps the `spawn` option; `reset` closes tracked streams as written. Every `ctx.box.` in the routes and tool → `ctx.slots.get('sandbox', { agent }).display` with `display: 'unavailable'` when the sandbox has no `display`. "Browser handle for other plugins" → "the `browser` slot; `BoxBrowser` is the `box` provision". The `computer` tool is hidden (consumer status hint) when the active sandbox has no `display`. Screen card: add the `kind:'url'` iframe branch; the RFB filter and ws proxy apply to `kind:'rfb'` only. Tests: `box.test.ts`→`docker.test.ts`; "`Box` is faked across the tests (`createCtx({box})`)" → "`makeCtx`'s `fakebox` provider gains `display` no-ops". Depends-on gains this spec.
- **`2026-10-22-chrome-import-design.md`.** "Box browser interface (owned by the live-view work)" → "the `browser` slot (`ctx.slots.get('browser', { agent })`): `cdp`, `onStart`". "if live-view is not merged, `cdp()` returns null" → "if no browser provider is ready, `get` throws `SlotError` → 409 `no_browser`; a provider whose `ensure` is `'unavailable'` also → 409". Tests use a fake browser provider plugin instead of a fake `BoxBrowser`. Depends-on: this spec instead of "live-view first" (live-view still provides the real `box` browser).
- **`2026-10-22-voice-design.md`.** `plugins/voice/transcribe.ts` becomes the `transcriber:openai` provision (`provides` on the voice manifest, `status` = key present via the `getOpenAiKey` seam, later `resolveKey`); `voice` gains `consumes: ['transcriber']`; `status(ctx)` for dictation comes from `ctx.slots.status('transcriber')`; `POST /api/voice/transcribe` calls `ctx.slots.get('transcriber').transcribe(...)`; the `whisper-1` fallback stays inside the provider. `/speak` and TTS are untouched (not a slot). Tests: `voice.test.ts` runs `transcriberContract` on the provision with a fake fetch.
- **`2026-10-22-meetings-design.md`.** The `Transcriber` interface is the slot's; delete `openAiTranscriber(key, fetch)` and `ctx.meetings.transcriber`; `meetings` gains `consumes: ['transcriber']` and resolves per chunk; `status()` from the slot; tests register a `FakeTranscriber` as a provider plugin and choose it with `slotDefaults`.
- **`2026-10-22-triggers-design.md`.** `notify` plugin: `consumes: ['notify']`, `provides: [{slot:'notify', id:'ntfy', impl: {push}}]`; `notify_config` drops `provider`; the tool and `routine_report {notify:true}` call `ctx.slots.get('notify', { agent }).push(...)`; "Pushover and Telegram slot in later" → "as further `notify` providers"; `notifyContract` in its tests. The 20/hour cap stays on the consumer.
- **`2026-10-21-apps-google-mcp-design.md`.** Catalog: provider-only plugins are hidden; `AppRow.engines`; a consumer's tool list includes the active provider's extra tools; the detail page shows the Engine line. One paragraph under "Core: catalog and policy".
- **`2026-10-21-providers-and-settings-design.md`.** Add "Capabilities" to the Advanced sections list after Providers, and one line under "Provider layer": the model layer is not a capability slot.
- **`2026-10-22-vault-design.md`.** `tools/box.ts` → `plugins/computer/tools.ts` in the two places it is named; `web_fetch` stays as described (local or server tool, never substituted). The Touch ID IPC and the `strength`/proof/nonce design become the `secure-approval` slot: `touchid` (server verifier plus the Electron counterpart it already describes) and a new `password` provider; the resolve route calls `ctx.slots.get('secure-approval', {client}).verify(...)`; its tests run `secureApprovalContract` on both. The vault's own sealed secrets keep using `secrets.ts`, which now reads its master key from `credential-store`.
- **`2026-10-22-meetings-design.md` (platform part).** `SystemAudioSource` and the A/B/C probe order → the `audio-capture` slot: provider declarations on the `meetings` manifest, renderer implementations `sck`/`loopback`/`pipewire`/`device`/`mic` under the same ids, the start dialog shows `resolved` and lets the owner override through `PUT /api/capabilities/audio-capture`; the "owner decision 1" becomes "build `sck`". `audioCaptureContract` in the renderer tests.
- **`2026-10-22-chrome-import-design.md` and `2026-10-22-imessage-design.md` (platform note).** One sentence each: `status` is `needs_connection` "Not available on this platform" unless an online daemon reports `platform: 'darwin'` and the capability; nothing else changes.
- Unchanged: canvas, files-and-crew, sections, onboarding, viewers-uploads, widgets.

## Left to the builder

- The exact shape of the in-memory file map in the Docker test fake, and whether `label` on `FakeBox` returns a constant.
- How `Slots.providers` caches (a scan of ≤20 manifests per call is fine; cache if `register` makes it wrong).
- Whether `buildSystem` gets a per-`context` time cap (10 s suggested) or relies on the provider.
- Copy and layout of the Capabilities section and Bot-editor disclosure within existing tokens.
- The `optmem` guide line wording (it must still tell the model to answer a nap before its next action).

## Left out on purpose

- A page-reader (`web_fetch`) slot: today's local SSRF-guarded fetch and the Anthropic server fetch are enough; add a slot when a reader service is wanted.
- A `speech` (TTS) slot: one implementation (`say`/OpenAI inside the voice spec) and it is renderer-driven.
- Per-turn pinning of providers; a mid-turn swap resolves per call, documented above.
- A plugin-level `requires: 'sandbox'` hint: `requires: 'box' | 'mac'` stays as the catalog hint it is.
- Per-platform settings (`capabilities[slot][platform]`): `auto` plus an explicit choice covers every case named so far; add the record if an owner ever needs "Touch ID on the Mac but password on the Windows app" explicitly.
- A `webauthn` secure-approval provider and a Telegram one-time-code provider: named so their `platforms` are obvious, not built.

## Decisions the owner should confirm

1. `memory_recall {regex}` → `{query}` and the new `scope` property on both memory tools: a one-time schema change (one cache miss per Bot) for a provider-neutral surface.
2. Settings placement: Settings › Capabilities (Advanced) plus an Engine line on Apps detail, rather than a "Plugins" section (there is none; Apps is a page).
3. The `model` search provider keeps the Brave fallback inside it (today's behaviour exactly). The alternative is making Brave an explicit choice only, which would change Fireworks Bots that have a key.
4. Touch ID stays in the Electron app (a client provider), not a daemon-side Swift helper; `password` is added as the universal method so the phone and Telegram clients can confirm strong approvals.
5. `audio-capture` moves from a renderer probe to a slot resolved by the server; the `sck` Swift helper becomes a provider to build, and `mic` is what a phone gets.
6. The `mac` plugin keeps its id and is relabelled "Your computer"; `requires: 'mac'` stays as is.

## Implementation plan

Each task is one commit with its tests green and the golden test (from task 2 on) unchanged unless the task says so.

1. **Core slot registry and manifest fields.** `slots.ts` (types, all ten interfaces, `SLOTS`, `Slots`, `SlotError`, `slotRoutes`), protocol `SLOT_IDS`/`Side`/`Platform`/`CapabilitySlot`/`AudioCapture`/`Settings.capabilities`/`Agent.capabilities`/`PluginManifestDto.provides|consumes`, `settings.ts` zod, `http.ts` `agentPatch`, `registry.ts` `status`/`activeFor`/awaited hooks, `snapshot.ts` async `buildSystem` and its two `loop.ts` call sites, `ctx.slots` with `SLOT_DEFAULTS` in `builtin.ts` and `createCtx({slotDefaults})`, `slots.contract.ts` with every factory. Tests: registry, routes, async hooks, cleanliness list extended. No consumer changes; existing tests pass.
2. **Platform awareness.** `available`/`resolve`/`auto` in `Slots`, `UcHelloRequest.platform` and `Machine.platform` (daemon `transport.ts`, server hello handling, bridge fixtures, `darwin` default), `X-Boathouse-Client` in the renderer `api.ts`/`sse.ts` and read in `slotRoutes`; the platform tests. Still no consumer changes.
3. **Golden snapshot test.** `snapshot.golden.test.ts` and its fixture, generated from the tree at task 2.
4. **Sandbox to the `computer` plugin.** Move `box.ts` and `tools/box.ts`, `provides`/`consumes`, box routes and `onAgentDelete` into `computer`, remove `ctx.box`, `makeCtx` fake provider, `BoxResponse` rename plus the RightPane line, `docker.test.ts` with `sandboxContract`. Golden unchanged.
5. **Memory split with scopes.** After `ui/shared-memory` merges: `plugins/optmem/` and the slimmed `plugins/memory/`, `query` rename and `scope` on both tools, the safety rule in `memory_note`, export/import routes, `optmem.test.ts` with `memoryContract` and `memoryToolContract`, memory split tests, hooks-test `MEM_LINE` and golden fixture updated in this commit only.
6. **Search slot in `web`.** `model` and `brave` provisions, per-turn tool rule, `searchContract`, web tests. Golden unchanged.
7. **`local-exec` and `credential-store`.** `mac` plugin: `consumes: ['local-exec']`, `zsh` provision over the existing bridge code, `shell` on the `exec` frame (daemon validates), the context line, the description edit; `secrets.ts` reads the master key from `credential-store:file` (provided by a tiny built-in `secrets` plugin or the `providers` plugin, builder's pick). `localExecContract`, `credentialStoreContract`. Golden updated for the `host_shell` description only, in this commit.
8. **Catalog and policy.** `apps.ts`: hide providers, `engines`, extra tools in rows and in the tool-policy `PUT`; catalog tests.
9. **Desktop.** Settings › Capabilities with platform pills and Auto rows, Bot editor disclosure, Apps Engine line with Export/Import on Memory, `lib/capabilities.ts` with its test; manual checklist run.
10. **Spec edits.** Apply the "Edits to the batch-2 specs" list; no code.

## Owner answers (2026-10-21)

- Decision 2 changed: engines are picked **inside Settings › Plugins** (the page batch 2 added), with an Engine select per capability there and the Engine line on Apps detail. There is no separate Settings › Capabilities page; task 9 builds this into the Plugins page instead. User-visible copy says "Tweaker mode", never "Advanced".
- Decisions 1 and 3–6 accepted as written.
