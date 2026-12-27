import { SETTINGS_PATHS } from '@boathouse/protocol'
import { PLATFORMS, SLOT_IDS } from '@boathouse/protocol'
import { denyNonOwner } from './auth.js'
import type { Agent, AuthorizedBy, BoxState, CapabilitySlot, ChromeCookie, ChromeOrigin, ChromeProfile, DirEntry, MemoryLine, MemoryScope, Platform, PluginState, AnyProviderId, Side, SlotId } from '@boathouse/protocol'
import type { Hono, Context } from 'hono'
import { z } from 'zod'
import type { ToolParam } from './claude.js'
import type { Ctx } from './ctx.js'
import type { PluginManifest, PluginStatus } from './plugins/types.js'
import { errMsg, HttpError } from './util.js'

export type { Platform, Side, SlotId }
/** `appWide`: one choice for the whole app (no per-Bot override). */
export const SLOTS: Record<SlotId, { label: string; side: Side; appWide?: true }> = {
  sandbox: { label: "Bot's computer", side: 'server' }, browser: { label: 'Browser', side: 'server' }, memory: { label: 'Memory', side: 'server' },
  search: { label: 'Web search', side: 'server' }, transcriber: { label: 'Transcription', side: 'server' }, notify: { label: 'Phone notifications', side: 'server' },
  'credential-store': { label: 'Secret storage', side: 'server', appWide: true }, retrieval: { label: 'Document search', side: 'server', appWide: true },
  'local-exec': { label: "Owner's computer", side: 'agent' }, 'browser-logins': { label: "Owner's browser logins", side: 'agent', appWide: true }, 'secure-approval': { label: 'Approval confirmation', side: 'client' }, 'audio-capture': { label: 'Meeting audio', side: 'client' },
  'local-runtime': { label: 'Local model', side: 'server', appWide: true },
}

// ---- sandbox ----
export interface ExecOpts {
  timeoutSec?: number; signal?: AbortSignal; onChunk?: (s: string) => void
  /** Server code only (never set from tool input): run as the sandbox's screen-and-browser user instead of the Bot's unprivileged one. */
  as?: 'screen'
  /** Server code only: text fed to the command's stdin (keeps bytes out of argv and logs). */
  input?: string
  /** Server code only, when it reads the output as data: characters to keep (default 100,000). Past it the middle is dropped and the result says `cut`. */
  maxOutput?: number
  /** `signal` ended the wait, but the command could not be confirmed gone from the sandbox: what `Tasks` needs to go on stopping it. */
  onStopFailed?: (job: { pid: number; logPath: string }) => void
}
export interface ExecResult { output: string; exitCode: number | null; /** The middle of `output` is missing: it was longer than what is kept. */ cut?: boolean }
/** Server code only. `as`: 'screen' is the screen-and-browser user, 'bot' the Bot's own unprivileged one (the default). There is no root. */
export interface ExecArgvOpts { as?: 'screen' | 'bot'; input?: string; timeoutSec?: number; signal?: AbortSignal; detach?: boolean; /** As ExecOpts.maxOutput. */ maxOutput?: number }
export type DisplayAction =
  | { type: 'click'; x: number; y: number; button?: 'left' | 'right' | 'middle'; count?: 1 | 2 | 3; /** Held for the click: ctrl, shift, alt, super. */ modifiers?: string[] }
  | { type: 'move' | 'drag'; x: number; y: number; toX?: number; toY?: number; /** Drag only. */ button?: 'left' | 'right' | 'middle'; /** Drag only: points to pass through (at most 20); the last one is the end. */ path?: { x: number; y: number }[] }
  | { type: 'type'; text: string }
  | { type: 'key'; keys: string }
  | { type: 'keydown' | 'keyup'; key: string }
  | { type: 'hold'; key: string; /** 0.1 to 10. */ seconds: number }
  | { type: 'mousedown' | 'mouseup'; button?: 'left' | 'right' | 'middle'; x?: number; y?: number }
  | { type: 'scroll'; x: number; y: number; dir: 'up' | 'down' | 'left' | 'right'; amount: number; modifiers?: string[] }
export interface DisplayStream { send(b: Buffer): void; onData(cb: (b: Buffer) => void): void; onClose(cb: () => void): void; close(): void }
export type DisplayView =
  | { kind: 'rfb'; open(): Promise<DisplayStream> }
  | { kind: 'url'; url: string; control?: boolean }
export interface SandboxDisplay {
  size: { width: number; height: number }
  /** ready: the screen is up. asleep: it would start on ensure. unavailable: no display image or no Docker. Never starts anything. */
  status(agentId: string): Promise<'ready' | 'asleep' | 'unavailable'>
  ensure(agentId: string): Promise<'ready' | 'unavailable'>
  /** `peek`: a preview's look, not a use: it never starts the box or holds off its idle stop, and a failed one is not logged (the next comes in seconds). */
  screenshot(agentId: string, o?: { maxWidth?: number; /** Draw the mouse pointer. */ pointer?: boolean; /** Also return a fingerprint of every full-size pixel. */ pixels?: boolean; peek?: boolean }): Promise<{ jpegBase64: string; width: number; height: number; pixels?: string }>
  /** A region of the screen at native resolution, scaled down only past `maxWidth`. Optional: a screen without it has no zoom. */
  zoom?(agentId: string, region: { x: number; y: number; width: number; height: number }, o?: { maxWidth?: number; signal?: AbortSignal }): Promise<{ jpegBase64: string; width: number; height: number }>
  input(agentId: string, a: DisplayAction, o?: { signal?: AbortSignal }): Promise<void>
  view(agentId: string): Promise<DisplayView>
}
export interface SandboxProc { write(s: string): void; end(): void; kill(): void; exited: Promise<number | null> }
export interface Sandbox {
  state(agentId: string): Promise<BoxState>
  /** Short human label for the UI. */
  label(agentId: string): string
  exec(agentId: string, command: string, o?: ExecOpts): Promise<ExecResult>
  /** Run one program with an argument vector: no shell, so model text never becomes a command string. Callers check it exists. `detach` returns at once. */
  execArgv?(agentId: string, argv: string[], o?: ExecArgvOpts): Promise<ExecResult>
  /** The whole file as text, byte for byte when it is UTF-8. A file over 5 MB comes back as its start and a last line `[truncated: only the first 5 MB of this file is shown]`; nothing else may be left out unsaid. */
  readFile(agentId: string, path: string, o?: { signal?: AbortSignal }): Promise<string>
  writeFile(agentId: string, path: string, content: string, o?: { signal?: AbortSignal }): Promise<void>
  list(agentId: string, path: string, o?: { signal?: AbortSignal }): Promise<string>
  reset(agentId: string): Promise<void>
  /** Create and start the sandbox because the owner asked. A provider that has it never starts from any other call. */
  start?(agentId: string): Promise<void>
  /** Stop the sandbox without erasing it. */
  stop?(agentId: string): Promise<void>
  /** Snapshot, then recreate the container from the current image and limits on next start; volumes (files, logins) are kept. */
  update?(agentId: string): Promise<void>
  /** Stop the box and copy its home and browser volumes into snapshot volumes. */
  snapshot?(agentId: string): Promise<void>
  /** Put the snapshot back over the live volumes. Throws when there is no snapshot. */
  restore?(agentId: string): Promise<void>
  /** Resource use of a running box (never starts it); undefined when not running. */
  stats?(agentId: string): Promise<{ cpuPct?: number; memBytes?: number; memLimitBytes?: number; diskBytes?: number } | undefined>
  /** Clear caches and /tmp inside a running box. */
  cleanup?(agentId: string): Promise<{ freedBytes: number }>
  /** Show or hide the dock (taskbar) of a running box. */
  dock?(agentId: string, show: boolean): Promise<void>
  /** Remove box volumes (including snapshots) whose Bot id is not in `keep`; returns the volume names removed. */
  removeOrphans?(keep: Set<string>, o?: { /** Only `-snap` volumes. */ snapOnly?: boolean }): Promise<string[]>
  /** App quit: stop the boxes that are doing nothing but showing their screen. */
  stopIdle?(): Promise<void>
  /** Arm the idle stop for boxes already running (server restarted). */
  adoptRunning?(): Promise<void>
  /** Present when this kind of sandbox can have a screen. */
  display?: SandboxDisplay
  /** Raw byte pipe inside the sandbox: to 127.0.0.1:<port> (the screen's RFB), or `'cdp'`, the browser's DevTools socket that only the screen user can open. */
  pipe?(agentId: string, target: number | 'cdp'): Promise<DisplayStream>
  /**
   * True when the Bot's commands (exec, spawn, files, copyOut) run as an unprivileged user that cannot read the browser profile, so logins
   * imported into the browser stay out of the Bot's reach. Starts the sandbox if needed.
   */
  isolated?(agentId: string): Promise<boolean>
  /** Long-lived process with piped stdio (code mode). */
  spawn?(agentId: string, argv: string[], o: { onStdout(s: string): void; onStderr(s: string): void }): Promise<SandboxProc>
  /** Binary-safe copy of one regular file out of the box. Paths: the box home or /tmp only; symlinks and files over `maxBytes` (default 100 MB) are refused. */
  copyOut?(agentId: string, path: string, o?: { maxBytes?: number; signal?: AbortSignal }): Promise<Buffer>
}

// ---- browser ----
export interface CdpClient { send(method: string, params?: object, sessionId?: string): Promise<unknown>; close(): void }
export interface Browser {
  /** Start the Bot's browser if needed (idempotent). */
  ensure(agentId: string): Promise<'ready' | 'unavailable'>
  /** null = not running. */
  cdp(agentId: string): Promise<CdpClient | null>
  /** `cb` may be async: the browser is not handed to its first user until it settles (a pending revoke must land before any navigation). */
  onStart(agentId: string, cb: () => unknown): () => void
  /** True when the browser's cookies live outside any sandbox (the app's tabs): its availability says nothing about a Bot computer's state. */
  hostBound?: true
  view?(agentId: string): Promise<DisplayView | null>
}

// ---- memory ----
export interface MemoryStore {
  /** Returns the model-facing result text. `agentId` is the writer; for `owner` scope it is attribution only. Default scope `bot`. */
  note(agentId: string, text: string, o?: { scope?: MemoryScope; source?: string; at?: number; /** Retire this line id; the new line replaces it (soft-delete). */ supersedes?: string; /** Background capture: do not re-pin this chat's memory block, so its cached prefix is kept; the line shows in the next chat. */ keepPin?: boolean }): Promise<string>
  /** Throws what `note` would throw for this text, so callers can fail before slow work. */
  check?(text: string): void
  /** Default: both scopes. */
  recall(agentId: string, query: string, o?: { scope?: MemoryScope }): Promise<string>
  /** The context block for a turn, or undefined. `has` tells which tools the turn has. */
  /** `o.agent`: the Bot as this turn sees it (a settings preview passes an unsaved copy); default is the stored Bot with that id. */
  wake(agentId: string, has: (tool: string) => boolean, o?: { agent?: Agent }): Promise<string | string[] | undefined>
  list(o?: { agentId?: string; scope?: MemoryScope }): Promise<MemoryLine[]>
  /** The summaries over one scope's lines (`hi` exclusive). Absent on a provider with no summaries. */
  tree?(o: { agentId?: string; scope?: MemoryScope }): Promise<{ lo: number; hi: number; text: string }[]>
  remove(id: string): Promise<boolean>
  /** Replace one line's text. Absent on a provider that cannot edit. Summaries covering it should be dropped. */
  edit?(id: string, text: string): Promise<boolean>
  /** Both scopes. */
  purgeSource(source: string): Promise<number>
  /** `bot` scope only: owner-scope lines a deleted Bot wrote stay. */
  onAgentDelete(agentId: string): Promise<void>
}

// ---- search ----
export interface SearchProvider {
  /** The host local `search` calls: a trusted domain skips the tainted-turn ask. */
  host?: string
  /** Model-side: the server tools to send when the turn's model provider has a built-in. */
  serverTools?(modelProvider: AnyProviderId): ToolParam[]
  /** Local search run by the server. Absent when model-side only. */
  search?(query: string, o: { signal?: AbortSignal }): Promise<string>
}

// ---- transcriber / notify / credential-store ----
export interface Transcriber {
  /** Optional cheap guess at a still-running utterance (rolling partials); callers fall back to `transcribe({ fast: true })`. */
  partial?(audio: { bytes: Buffer; mime: string }, o?: { language?: string }): Promise<{ text: string }>
  transcribe(audio: { bytes: Buffer; mime: string }, o?: { prompt?: string; language?: string; /** Prefer speed over accuracy (a provider may pick a smaller model). */ fast?: boolean }): Promise<{
    text: string
    /** Speaker turns with ms offsets inside the audio (local whisper with a `-tdrz` model only). */
    turns?: { t0: number; t1: number; text: string }[]
    /** Server-internal: the 16 kHz mono s16le wav whisper ran on; present only with `turns`, for voiceprints. Never stored or sent. */
    wav?: Buffer
    /** Local whisper only: which path ran (warm server or cold CLI), for latency logs. */
    engine?: 'server' | 'cli'
  }>
}
export interface Notifier { push(n: { title?: string; message: string; urgent?: boolean }): Promise<void> }
export interface CredentialStore {
  get(name: string): Promise<string | undefined>
  set(name: string, value: string): Promise<void>
  del(name: string): Promise<void>
}

// ---- native slots ----
export interface LocalExec {
  /** For the context line and approval detail: "zsh on macOS". */
  shell: { id: 'zsh' | 'sh' | 'bash' | 'powershell'; label: string; pathHint: string }
  exec(cmd: string, o: { cwd?: string; timeoutSec: number; signal: AbortSignal; authorizedBy: AuthorizedBy; machineId?: string; onChunk?: (s: string) => void }): Promise<{ output: string; exitCode: number | string }>
  read(path: string, authorizedBy: AuthorizedBy, o?: { machineId?: string }): Promise<string>
  /** The file's raw bytes (a PDF), through the same daemon `read` frame and its path checks. */
  readBytes(path: string, authorizedBy: AuthorizedBy, o?: { machineId?: string }): Promise<Buffer>
  ls(path: string, authorizedBy: AuthorizedBy, o?: { machineId?: string }): Promise<DirEntry[]>
  /** `undoId`: the old file was saved and `restore` can put it back; `note`: why not ("no undo: file too large"). */
  write(path: string, content: string, authorizedBy: AuthorizedBy, o?: { machineId?: string }): Promise<{ undoId?: string; note?: string } | void>
  /** Put back what the `write` that returned `undoId` replaced. Returns a plain message; refuses when the file changed since. */
  restore?(undoId: string, authorizedBy: AuthorizedBy, o?: { machineId?: string }): Promise<string>
}
/** Cookies of the browser on the owner's own computer (Chrome import). Reading values asks the OS for the browser's key, which the owner sees as a prompt. */
export interface BrowserLogins {
  /** "Chrome on macOS" */
  label: string
  /** The sites that browser has cookies for. No values, no OS prompt. */
  origins(profile?: string, browser?: string): Promise<{ machine: string; profiles: ChromeProfile[]; origins: ChromeOrigin[] }>
  /** Cookie values of the given sites only (as `origins` names them). Throws an Error with a `code` of no_daemon, timeout, refused or failed. */
  cookies(sites: string[], profile?: string, browser?: string): Promise<{ cookies: ChromeCookie[]; skipped: Record<string, number>; /** The computer they came from, for the grant row. */ machine?: string }>
}
export interface SecureApproval {
  /** Something the client must satisfy: a nonce to attest, a challenge, or a password prompt. */
  challenge(approvalId: string): Promise<{ method: string; nonce: string; expiresAt: number }>
  /** The server-side check of what the client sent back. */
  verify(approvalId: string, proof: Record<string, unknown>): Promise<boolean>
}

// ---- retrieval ----
export type ChunkKind = 'text' | 'markdown' | 'pdf' | 'docx' | 'sheet' | 'code' | 'transcript' | 'memory'
export interface RagDoc { id: string; owner: string; kind: 'file' | 'memory' | 'meeting'; ref: string; title: string; text: string; source?: string; updatedAt: number; chunker?: ChunkKind; /** 0..1 preference. Missing leaves the stored value. */ importance?: number; /** Times this doc was returned. Missing leaves the stored count. */ uses?: number }
export interface RagHit { docId: string; owner: string; kind: string; ref: string; title: string; chunk: string; meta: Record<string, unknown>; score: number; source?: string; /** Cosine, when the chunk came from the semantic list. */ sim?: number; /** Came from the keyword list. */ kw?: boolean; /** A keyword match or a clearly relevant semantic one (the bar for unprompted excerpts). */ strong?: boolean }
/** A local model server. Chat and completion are required; logprobs and embeddings are optional. */
export interface LocalRuntime {
  detect(): Promise<{ installed: boolean; running: boolean; version?: string }>
  listModels(): Promise<{ id: string; label: string; /** What the server reports for this model, when it does. */ contextWindow?: number }[]>
  chat(o: { model: string; messages: { role: string; content: string }[]; signal?: AbortSignal }): Promise<{ text: string }>
  complete(o: { model: string; prompt: string; signal?: AbortSignal }): Promise<{ text: string }>
  logprobs?(o: { model: string; prompt: string; n: number; signal?: AbortSignal }): Promise<{ token: string; logprob: number }[]>
  embed?(texts: string[], o?: { model?: string; kind?: 'query' | 'document'; signal?: AbortSignal }): Promise<number[][]>
}

export interface Retrieval {
  mode: 'hybrid' | 'keyword'
  /** Queue (or re-queue) a document; a same-hash document is a no-op. */
  upsert(doc: RagDoc): void
  remove(docId: string): void
  removeOwner(owner: string): void
  search(q: string, o: { owners: string[]; kinds?: RagDoc['kind'][]; ref?: string; folder?: string; k?: number; signal?: AbortSignal; only?: 'keyword' | 'semantic' }): Promise<RagHit[]>
  /** Wait until the queue is empty (tests, eval). */
  idle(): Promise<void>
  stats(): { docs: number; chunks: number; queued: number; failed?: number; paused?: string; embedder?: string }
}

export interface SlotImpl {
  sandbox: Sandbox; browser: Browser; memory: MemoryStore; search: SearchProvider; transcriber: Transcriber; notify: Notifier
  'credential-store': CredentialStore; retrieval: Retrieval; 'local-runtime': LocalRuntime; 'local-exec': LocalExec; 'browser-logins': BrowserLogins; 'secure-approval': SecureApproval
  /** Runs entirely in the client; the server only arbitrates. */
  'audio-capture': undefined
}

export interface Provision<S extends SlotId = SlotId> {
  slot: S
  /** Unique within the slot: `[a-z0-9-]{1,40}`. */
  id: string
  label: string
  description?: string
  /** Agent and client slots: the platforms this provider runs on; absent = any. Server slots: must be absent (OS limits go in `status`). */
  platforms?: Platform[]
  /** A provider that needs the ctx (a db) gives a sync factory; `Slots.get` calls it once per ctx and keeps the result. */
  impl: SlotImpl[S] | ((ctx: Ctx) => SlotImpl[S])
  /** Cheap config check, never a liveness probe. Default: the owning plugin's own `status` hook. */
  status?(ctx: Ctx): PluginStatus
}

/** What the registry resolves against. */
export interface Where { agent?: Agent; client?: Platform }

export class SlotError extends Error {
  constructor(public slot: SlotId, public provider: string, reason: string) {
    super(`${SLOTS[slot].label} provider "${provider}" is not available: ${reason.replace(/[.\s]+$/, '')}. Choose another in ${SETTINGS_PATHS.engines}.`)
  }
}

const ID_RE = /^[a-z0-9-]{1,40}$/
const NOT_HERE = 'Not available on this platform'
/** What to do about it. An agent slot (no platform prefix: agents read this text, and there is no provider to choose) needs the desktop app paired on that kind of computer. */
const notHere = (slot: SlotId): string => (SLOTS[slot].side === 'agent' ? 'no computer of that kind is paired. Open the Tabs desktop app on it' : NOT_HERE)

/** Startup check for one plugin's provisions against the others'. Throws naming both plugins. */
export function checkProvisions(m: PluginManifest, others: Iterable<PluginManifest>): void {
  for (const p of m.provides ?? []) {
    if (!ID_RE.test(p.id)) throw new Error(`plugin ${m.id}: provider id "${p.id}" must match ${ID_RE}`)
    if (SLOTS[p.slot].side === 'server' && p.platforms) throw new Error(`plugin ${m.id}: ${p.slot} is a server slot; provider "${p.id}" cannot declare platforms`)
    for (const o of others) if (o.id !== m.id && o.provides?.some((q) => q.slot === p.slot && q.id === p.id)) throw new Error(`${p.slot} provider "${p.id}" declared by both ${o.id} and ${m.id}`)
  }
}

/** Readiness of one provision: its own `status`, else its plugin's own `status` hook (never the registry's derived one, so no recursion). */
export function provisionStatus(ctx: Ctx, pluginId: string, p: Provision): PluginStatus {
  try { return (p.status ?? ctx.plugins.get(pluginId)?.status)?.call(ctx.plugins.get(pluginId), ctx) ?? { state: 'ready' } } catch (e) { return { state: 'error', error: errMsg(e) } }
}
const why = (st: PluginStatus): string => (st.state === 'error' ? st.error : st.state === 'needs_connection' ? (st.hint ?? 'needs setup') : 'needs review')

/** `ctx.slots`. Knows nothing about any particular slot beyond the interface names. */
export class Slots {
  private made = new WeakMap<object, SlotImpl[SlotId]>()
  /** `dynamic`: a default that depends on what is connected (used only while nothing is chosen). */
  constructor(private ctx: Ctx, readonly defaults: Record<SlotId, string>, private dynamic: Partial<Record<SlotId, (ctx: Ctx) => string>> = {}) {}

  providers(slot: SlotId): { pluginId: string; p: Provision }[] {
    const off = this.ctx.plugins.offTest()
    return this.ctx.plugins.list().filter((m) => !off(m.id)).flatMap((m) => (m.provides ?? []).filter((p) => p.slot === slot).map((p) => ({ pluginId: m.id, p })))
  }

  /**
   * Can this provision run here? server: always. agent: a daemon of a listed platform is paired (online or not, so a daemon
   * that drops for a minute does not make the Bot's tools, and its cached prefix, flap; a call to an offline one fails with the bridge's own message).
   * client: the request's client is listed.
   */
  available(slot: SlotId, p: Provision, w: Where): boolean {
    const side = SLOTS[slot].side
    if (side === 'server') return true
    if (side === 'agent') return this.ctx.bridge.listMachines().some((m) => (!p.platforms || p.platforms.includes(m.platform)))
    return !!w.client && (!p.platforms || p.platforms.includes(w.client))
  }

  /** Platform of the machine an agent's host tools run on: the placement rule's pick, else its box, else the global box, else home (offline ones included, as `available` counts them). */
  private targetPlatform(agent?: Agent): Platform | undefined {
    const b = this.ctx.bridge
    const wanted = agent?.agentBox ?? this.ctx.settings.get().agentBox ?? undefined
    const placed = agent ? b.resolveBox(agent, this.ctx.settings.get()) : undefined // the owner's Run work on rule: pinned machine, Cloud or Local, else Auto = cloud
    const m = placed?.machine ?? b.connectedMachine(wanted) ?? (wanted ? b.machines.get(wanted) : undefined) ?? b.machines.list().find((x) => x.home)
    return m?.platform ?? (m ? 'darwin' : undefined)
  }

  /** Bot override, else Settings.capabilities, else the slot default. Never consults readiness. */
  chosen(slot: SlotId, agent?: Agent): string {
    return agent?.capabilities?.[slot] ?? this.ctx.settings.get().capabilities[slot] ?? this.dynamic[slot]?.(this.ctx) ?? this.defaults[slot]
  }

  /** `chosen`, with `auto` resolved to the single most specific available provider. */
  resolve(slot: SlotId, w: Where): { id: string; pluginId: string; p: Provision } | { id?: undefined; reason: string } {
    const id = this.chosen(slot, w.agent)
    const all = this.providers(slot)
    if (id !== 'auto') {
      const f = all.find((x) => x.p.id === id)
      if (f) return { id, pluginId: f.pluginId, p: f.p }
      const off = this.ctx.plugins.list().find((m) => this.ctx.plugins.isOff(m.id) && m.provides?.some((q) => q.slot === slot && q.id === id)) // a provider on a plugin the owner turned off is not "not installed"
      return { reason: off ? `its plugin ${off.name} is turned off in ${off.app || off.connection ? SETTINGS_PATHS.apps : SETTINGS_PATHS.builtIn}` : 'not installed' }
    }
    const av = all.filter((x) => this.available(slot, x.p, w))
    let top = av.some((x) => x.p.platforms) ? av.filter((x) => x.p.platforms) : av
    // Several agent-side providers fit the paired machines: the one for the machine this Bot's tools run on wins.
    if (top.length > 1 && SLOTS[slot].side === 'agent') {
      const target = this.targetPlatform(w.agent)
      const mine = target ? top.filter((x) => x.p.platforms?.includes(target)) : []
      if (mine.length) top = mine
    }
    if (!top.length) return { reason: notHere(slot) }
    if (top.length > 1) return { reason: `Choose one in ${SETTINGS_PATHS.engines}` }
    return { id: top[0]!.p.id, pluginId: top[0]!.pluginId, p: top[0]!.p }
  }

  /** Readiness of the resolved provider. */
  status(slot: SlotId, w: Where = {}): PluginStatus & { provider?: string } {
    const r = this.resolve(slot, w)
    if (!('p' in r)) return this.chosen(slot, w.agent) === 'auto' ? { state: 'needs_connection', hint: r.reason } : { state: 'error', error: r.reason, provider: this.chosen(slot, w.agent) }
    if (!this.available(slot, r.p, w)) return { state: 'needs_connection', hint: notHere(slot) }
    return { ...provisionStatus(this.ctx, r.pluginId, r.p), provider: r.id }
  }

  /** The implementation, or throws SlotError. Never returns another provider. */
  get<S extends SlotId>(slot: S, w: Where = {}): SlotImpl[S] {
    const st = this.status(slot, w)
    if (st.state !== 'ready') throw new SlotError(slot, st.provider ?? this.chosen(slot, w.agent), why(st))
    const p = (this.resolve(slot, w) as unknown as { p: Provision<S> }).p
    if (typeof p.impl !== 'function') return p.impl
    if (!this.made.has(p)) this.made.set(p, p.impl(this.ctx))
    return this.made.get(p) as SlotImpl[S]
  }

  /** Plugin ids of the ready resolved providers for these slots, for this Bot (no client). */
  providerPlugins(slots: SlotId[], agent: Agent): string[] {
    const out = new Set<string>()
    for (const s of slots) {
      const r = this.resolve(s, { agent })
      if ('p' in r && this.status(s, { agent }).state === 'ready') out.add(r.pluginId)
    }
    return [...out]
  }
}

const clientOf = (c: Context): Platform | undefined => {
  const h = c.req.header('x-boathouse-client')
  return PLATFORMS.find((p) => p === h)
}

const putBody = z.object({ provider: z.union([z.string().regex(ID_RE), z.literal('auto'), z.null()]), agentId: z.string().optional() })

/** `GET /api/capabilities`, `PUT /api/capabilities/:slot`. */
export function slotRoutes(app: Hono, ctx: Ctx): void {
  const row = (id: SlotId, w: Where): CapabilitySlot => {
    const r = ctx.slots.resolve(id, w)
    const resolved = 'p' in r && ctx.slots.available(id, r.p, w) ? r.id : undefined
    return {
      id, label: SLOTS[id].label, side: SLOTS[id].side, ...(SLOTS[id].appWide ? { appWide: true } : {}), default: ctx.slots.defaults[id], global: ctx.slots.chosen(id),
      ...(resolved ? { resolved } : { reason: 'p' in r ? notHere(id) : r.reason }),
      overrides: Object.fromEntries(ctx.agents.list().flatMap((a) => (a.capabilities?.[id] ? [[a.id, a.capabilities[id]!]] : []))),
      providers: ctx.slots.providers(id).map(({ pluginId, p }) => {
        const st = provisionStatus(ctx, pluginId, p)
        const state: PluginState = st.state === 'ready' ? (p.id === resolved ? 'enabled' : 'available') : st.state
        return {
          id: p.id, label: p.label, ...(p.description ? { description: p.description } : {}), pluginId, ...(p.platforms ? { platforms: p.platforms } : {}),
          available: ctx.slots.available(id, p, w), state, ...(st.state === 'error' ? { error: st.error } : {}), ...(st.state === 'needs_connection' && st.hint ? { hint: st.hint } : {}),
        }
      }),
    }
  }
  const slotOf = (c: Context): SlotId => SLOT_IDS.find((s) => s === c.req.param('slot')) ?? (() => { throw new HttpError(404, 'No such capability') })()

  app.get('/api/capabilities', (c) => c.json(SLOT_IDS.map((id) => row(id, { client: clientOf(c) }))))

  app.put('/api/capabilities/:slot', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const slot = slotOf(c)
    const { provider, agentId } = putBody.parse(await c.req.json())
    const agent = agentId ? ctx.agents.get(agentId) ?? (() => { throw new HttpError(404, 'No such agent') })() : undefined
    if (agent && SLOTS[slot].appWide) throw new HttpError(400, `${SLOTS[slot].label} is one choice for the whole app, not per Bot`)
    const w: Where = { client: clientOf(c) }
    if (provider === 'auto') {
      const r = ctx.slots.resolve(slot, w)
      if (!('p' in r)) throw new HttpError(400, r.reason)
    } else if (provider) {
      const f = ctx.slots.providers(slot).find((x) => x.p.id === provider)
      if (!f) throw new HttpError(400, `No ${SLOTS[slot].label} provider "${provider}"`)
      if (!ctx.slots.available(slot, f.p, w)) throw new HttpError(400, `${f.p.label}: ${notHere(slot)}`)
      const st = provisionStatus(ctx, f.pluginId, f.p)
      if (st.state !== 'ready') throw new HttpError(400, `${f.p.label}: ${why(st)}`)
    }
    const next = { ...(agent ? agent.capabilities : ctx.settings.get().capabilities) }
    if (provider === null) delete next[slot]
    else next[slot] = provider
    if (agent) ctx.agents.update(agent.id, { capabilities: next })
    else ctx.settings.put({ capabilities: next }, 'owner')
    ctx.audit.log('capability_set', agent?.id, { slot, provider, ...(agent ? { agentId: agent.id } : {}) })
    return c.json(row(slot, { client: w.client }))
  })
}

/** How document search matches right now, for tool descriptions and result lines: meaning only while a hybrid engine is ready. */
export const searchHow = (ctx: Ctx): string => {
  try { return ctx.slots.get('retrieval').mode === 'hybrid' ? 'by meaning and words' : 'by words' } catch { return 'by words' }
}

/** True when a plugin's search engine would make a semantic search wait; it has been told to warm up. First asked, first answered: every registered plugin, enabled or not. */
export const engineCold = (ctx: Ctx): boolean => {
  for (const m of ctx.plugins.list()) try { if (m.engineCold?.(ctx)) return true } catch { /* a plugin's check never fails a search */ }
  return false
}
