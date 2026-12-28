import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { ConnectVia, Agent, AgentInput, AttachmentRef, ImageInput, InboxAction, InboxItem, InboxPublish, BotFrom, ManifestItem, LibraryItem, ConnectStep, MentionChip, Entry, EntryBody, Initiator, SendPromptRequest, SendPromptResponse, WidgetState, PluginManifestDto, AnyProviderId, Surface, Capability, ViewingRef, ContextSource, SearchHit, SuggestionPayload, Routine, Task, TrashItem } from '@tabs/protocol'
import type { Hono } from 'hono'
import type { Principal } from '../auth.js'
import type { Msg, ToolParam, TurnRequest } from '../claude.js'
import type { Ctx } from '../ctx.js'
import type { Provision } from '../slots.js'
import type { SlotId, SettingsSchema, CardSpec } from '@tabs/protocol'
import type { Target, ToolDef, TurnState } from '../tools/types.js'
import type { SkipFloor } from '../gateapi.js'
import type { Outcome, OutcomeHints } from '../outcome.js'

/** One openable thing in the context index. */
export interface IndexItem {
  /** 'file' | 'canvas' | 'doc' | 'skill' | 'chat' | 'output'. */
  kind: string
  /** The id its open tool takes. */
  id: string
  title: string
  /** Searchable content, also what the one-line summary is generated from and hashed on. */
  text: string
  updatedAt: number
  /** Token estimate of the whole item when `text` is only a part of it. */
  tokens?: number
  /** Untrusted content: never summarized by a model, never quoted in the prompt, searching it taints the turn. */
  untrusted?: { source?: string }
  /** Summary shown until a model one exists (default: first line of text). */
  fallback?: string
  /** Files the item only points at (a skill's sections). ctx_search looks in them and names the one that matched; they are not part of `text`, so not of the summary or the size either. Read only by a search. */
  files?(): { name: string; text: string }[]
}

export type ContextGroup = 'plugin' | 'memory' | 'files' | 'index'
export type ContentBlock = Exclude<Msg['content'], string>[number]
export type PluginStatus = { state: 'ready' } | { state: 'needs_connection'; hint?: string } | { state: 'needs_review' } | { state: 'error'; error: string }

/** A run ended (see `runEvent`). */
export interface RunEvent { event: 'Stop' | 'Interrupt' | 'SubagentStop'; agentId: string; sessionId: string; turnId: string }

/**
 * P1. Built-ins are code (`plugins/<id>/index.ts` default export); `mcp:<id>` plugins are registered at runtime
 * with `ctx.plugins.register(manifest)`.
 */
export interface PluginManifest extends Omit<PluginManifestDto, 'tools' | 'provides'> {
  tools: ToolDef[]
  /** A connection that is built in (Messages, the browser, coding engines): handed to every Bot like an installed app. */
  everyBot?: true
  /** Installed apps and `everyBot` plugins are turned on for every Bot when first seen. `false` skips that, and keeps it out of a new Bot's list: the owner turns it on per Bot. With `defaultEnabled: true` it is still a default for new Bots only. */
  autoEnable?: false
  /** Slot implementations this plugin offers (built-in plugins only). */
  provides?: Provision[]
  /** Slots this plugin's tools and routes use; it is unavailable while one has no ready provider. */
  consumes?: SlotId[]
  /** Anthropic server-side tools (e.g. web_search). Never deferred. */
  serverTools?: ToolParam[]
  /** Tools to use instead of `tools`/`serverTools` for this turn's model provider (Anthropic included). `model` is the turn's model id when known. */
  forProvider?(provider: AnyProviderId, ctx: Ctx, agent: Agent, readOnly?: boolean, model?: string): { tools?: ToolDef[]; serverTools?: ToolParam[] }
  /** Tool names whose results are untrusted content: reading one taints the turn (P5). Server tool names allowed. */
  untrusted?: string[]
  /**
   * Listed in the "not connected" index of the prompt so the Bot can suggest it. Default: true when the plugin has tools.
   * Set false for plugins that are not Bot-facing (voice).
   */
  suggestable?: boolean
  /** Always on for every Bot and the whole app; shown under the Core card instead of having its own switch. */
  partOfCore?: boolean
  /** Which section of the Core card this plugin is listed under (Settings > Plugins, Bot capabilities). Set on `partOfCore` plugins (always on) and on plugins that keep their own per-Bot switch. A plugin with a section has no card of its own. */
  coreSection?: string
  /** Still shown on the Plugins page (with its on/off switch) although `suggestable: false` keeps it out of the Bot's prompt. */
  listed?: boolean
  /** A runtime plugin that still needs its first connection (an MCP server a package declared): shown on Apps with a Connect button. */
  connectFirst?(ctx: Ctx): { auth: 'none' | 'bearer' | 'header'; header?: string } | undefined
  /** How the owner connects this plugin while it needs_connection (default: Google -> oauth, MCP -> mcp, else open its app page). */
  connectVia?(ctx: Ctx): ConnectVia | undefined
  /** Runtime readiness. Default ready. `needs_connection` / `error` plugins contribute no tools. */
  status?(ctx: Ctx): PluginStatus
  /** P6: drop anything this plugin stored when it is disconnected (its own stores; generic purge handles outputs; `purgeSource` handles the rest). */
  purge?(ctx: Ctx): void | Promise<void>
  /**
   * `collections`, `schema`, `routes` are boot-time only: read once at startup from built-in manifests.
   * Runtime-registered plugins (mcp:*) can't use them.
   * Coll tables this plugin owns (`ctx.store(name)`). Duplicates across plugins fail at startup.
   */
  collections?: string[]
  /**
   * Paired-device guard for a top-level settings namespace this plugin owns (key = the settings key): `(patch, stored) => true` when the patch LOOSENS it.
   * A non-owner PUT /api/settings that loosens any registered namespace is refused (403); tightening is allowed. Runs for every registered plugin, enabled or not.
   */
  deviceLoosens?: Record<string, (patch: Record<string, unknown>, stored: Record<string, unknown>) => boolean>
  /** Plugin-owned settings, stored under settings.plugins[id]. Never safety keys (rejected at boot). */
  settings?: SettingsSchema
  /** Metadata only; nothing renders it yet (iOS generic card lands in Phase 1). */
  cards?: Record<string, CardSpec>
  /** Raw CREATE TABLE IF NOT EXISTS statements this plugin owns. */
  schema?: string[]
  /** Version of what this plugin stores (tables, files, settings). Raise it when an older build could no longer read what this one writes; leaving it out counts as 1. Nothing reads it yet. */
  dataVersion?: number
  /** Subagent children never get this plugin's tools (no recursion, no owner's Mac, no schedules). */
  childExcluded?: boolean
  /**
   * Calls other plugins make into this one through `ctx.plugins.call(id, name, ...args)`. Runs with THIS plugin's scoped ctx, so it may use capabilities
   * (host_shell, ...) the caller lacks, and the caller never imports this plugin's modules. Args and results are plain data.
   */
  serve?(ctx: Ctx, name: string, ...args: unknown[]): unknown
  /** Mounted after the core routes, always behind owner auth (even outside /api). */
  routes?(app: Hono, ctx: Ctx): void
  /** Mounted before auth, like `/hooks/:id`. Only for routes that authenticate themselves (pairing). Boot-time only. */
  publicRoutes?(app: Hono, ctx: Ctx): void
  /** Resolve a non-owner bearer token (a paired device). Return undefined when it is not yours. `touch: false` is a stream's periodic re-check: answer the same, but slide no expiry and record no last-seen. */
  /** Paths a limited paired device (a code's `scope`) may reach: scope name -> path prefixes (an exact path or a prefix ending in `/`). A scoped token is refused everywhere else, owner grant or not. */
  principalScopes?: Record<string, readonly string[]>
  /**
   * Closed scopes: scope name -> every route a paired device with that scope may call, as 'METHOD /path' with no patterns. Everything else is refused, also a route added later, a longer path, and what every other scope may reach.
   * The first plugin that declares a scope here owns it: what others say about it, here or in `principalScopes`, is ignored.
   */
  closedScopes?: Record<string, readonly string[]>
  principal?(ctx: Ctx, token: string, opts?: { touch?: boolean }): Principal | undefined
  /**
   * Websocket upgrades this plugin serves, matched against the request path (no query). Boot-time only, like `routes`.
   * The handler authenticates the caller itself (`makeAuthenticate` from auth.ts, so paired-device tokens work too) and owns the socket; a path no plugin matches is destroyed.
   */
  upgrades?(ctx: Ctx): { pattern: RegExp; handle(req: IncomingMessage, socket: Duplex, head: Buffer, match: RegExpMatchArray): void }[]
  /** Interactive cards this plugin can post (`ctx.widget`), by namespaced type ('google.email'). */
  widgets?: Record<string, WidgetType>
  /** Persona text, only when the turn has one of this plugin's tools. */
  guide?: string
  /** Own system block(s) after the persona (omit to add none). `thread` is the id of the conversation when it is not the Bot's own (a thread a plugin drives). */
  context?(ctx: Ctx, agent: Agent, has: (tool: string) => boolean, thread?: string): string | string[] | undefined | Promise<string | string[] | undefined>
  /** `context` applies to every Bot whether or not the plugin has tools or is enabled for it (pair with `hidden`). */
  ambient?: boolean
  /** Names one of this plugin's `context` blocks for the context panel (default: the plugin's name, group 'plugin'). Metadata only. */
  contextInfo?(block: string): { label: string; group: ContextGroup } | undefined
  /**
   * Extra context-panel sources. `cover` marks transcript indexes those sources replace.
   * `compaction` is the last fold, including the sources from just before it.
   */
  contextSources?(ctx: Ctx, agent: Agent, sessionId: string): {
    sources: Omit<ContextSource, 'cachedTokens'>[]
    cover?(index: number): boolean
    compaction?: { turns: number; before: number; after: number; sources: Omit<ContextSource, 'cachedTokens'>[] }
  } | undefined
  /** A muted info line for an approval card of `toolName` for this Bot (e.g. which accounts it is signed in to). Info only: it never changes whether a card is shown. Errors are ignored. */
  approvalNote?(ctx: Ctx, agent: Agent, toolName: string): string | undefined
  /** Last step before any tool result (or tool error, or live output tail) for `agent` enters the model's context: return the text with anything this plugin must keep from the model removed. Sync and cheap (it runs on every result); errors are ignored. */
  scrubToolResult?(ctx: Ctx, agent: Agent, toolName: string, text: string): string
  /** A Bot's computer is about to stop (idle, owner, snapshot): save what lives only in its memory. Best effort; bounded to ~20 s. */
  beforeBoxStop?(ctx: Ctx, agentId: string): Promise<void>
  /** What this plugin's context blocks put into the prompt, for the turn manifest. Metadata only; must be cheap. */
  injected?(ctx: Ctx, agent: Agent, has: (tool: string) => boolean, thread?: string): ManifestItem[] | Promise<ManifestItem[]>
  /** What one of this plugin's tool calls opened (a file, a search hit, a loaded tool), for the turn manifest. */
  opened?(ctx: Ctx, agent: Agent, tool: string, input: Record<string, unknown>, output: string): ManifestItem[]
  /** A side chat this plugin runs for a Bot (a mission step): a send to it is allowed although it is not the Bot's one open chat. */
  ownsSession?(ctx: Ctx, sessionId: string): boolean
  /** Refuses a tool call before it is gated or run: return the reason (the model sees it as a tool error), undefined to let it through. Can only deny. Sync and cheap; errors are logged and treated as no refusal. */
  denyTool?(ctx: Ctx, t: Target, def: ToolDef): string | undefined
  /** This chat runs as under Skip permissions (a step the owner gave Full access). Same floors as Skip: send, payment, saved secrets still ask. Sync and cheap; errors count as no. */
  sessionSkip?(ctx: Ctx, t: Target): boolean
  /** Waives the card for one call of this chat (a step's Auto-accept edits). Never past taint, a floor, a danger-list hit, an Ask or a blocked surface. Sync and cheap; errors count as no. */
  waiveCard?(ctx: Ctx, t: Target, def: ToolDef, input: Record<string, unknown>): boolean
  /** The computer a chat's host_* calls must run on (a step's environment): a machine id or name. Overrides what the model names. */
  pinMachine?(ctx: Ctx, sessionId: string): string | undefined
  /** Adjusts the Bot for one chat before a turn (per-chat overrides). Return the same object for no change. */
  turnAgent?(ctx: Ctx, agent: Agent, sessionId: string): Agent
  /** Called with every model request a chat turn sends (the exact request view). Must not throw or mutate. */
  onRequest?(ctx: Ctx, info: { agentId: string; sessionId: string; request: TurnRequest }): void
  /** Message list for the model. The stored transcript is not changed. undefined leaves the list. */
  viewMessages?(ctx: Ctx, agent: Agent, sessionId: string, messages: Msg[]): Msg[] | undefined
  /** Server compaction for this request. undefined keeps `setting`. false turns it off. true asks for it. */
  serverCompaction?(ctx: Ctx, agent: Agent, sessionId: string, o: { setting: boolean; messages: Msg[] }): boolean | undefined
  /** Order of this plugin's `context` blocks (default 0, lower first; ties keep registration order). A late value keeps volatile blocks at the end of the cached prefix. */
  contextOrder?: number
  /**
   * Things a Bot can open on demand (files, canvases, docs...). Listed in the context index when the Bot has Context index on.
   * Return everything the plugin holds for this Bot; the index decides what fits. Must not throw for an empty store.
   */
  index?(ctx: Ctx, agent: Agent): IndexItem[]
  /**
   * Conversation driver: this plugin owns how a thread that is not one Bot's chat runs its turns.
   * `sendPrompt` / `interrupt` for an id it `owns` go to the plugin; it runs Bot turns with `ctx.loop.runTurn`.
   */
  threads?: ThreadDriver
  /**
   * Show the owner a "connect this app" prompt for plugin `m` in chat `t`, and return the sentence the model should relay (undefined: nothing was shown).
   * Core calls this through `ctx.plugins.showConnect` when a Bot meets an app that needs connecting; the plugin that owns the prompt decides whether to show one.
   * `o.suggest`: the Bot is only suggesting `m` (not calling one of its tools).
   */
  connectPrompt?(ctx: Ctx, t: Target, m: PluginManifest, o: { source: string; suggest?: boolean }): string | undefined
  /** A small status object for `/health` and the Dev mode summary, keyed by plugin id. Only loopback callers see it. Must be sync and never block; return undefined for nothing to report. Errors are skipped. */
  health?(ctx: Ctx): Record<string, unknown> | undefined
  /** Why this server is not fit for use yet because of this plugin, as one plain sentence; undefined when it is. About the whole server, not a Bot: `status` says whether Bots can use the plugin. Must be sync and never block. Nothing calls it yet. */
  ready?(ctx: Ctx): string | undefined
  /** Kill switch (Stop all): stop this plugin's own in-flight work without killing it; returns how many things it stopped. Called synchronously by Stop all; a throw is logged and never blocks it. A returned Promise is not awaited (Stop all stays immediate); its rejection is logged. */
  halt?(ctx: Ctx): number | void | Promise<number | void>
  /** Stop a Bot (per-Bot Stop, and Stop all for idle Bots): stop this plugin's in-flight work for that one Bot only; returns how many things it stopped. Sync; a throw is logged and never blocks the stop. */
  haltAgent?(ctx: Ctx, agentId: string): number
  /** Background jobs run by the kernel every `every` ms (cron later): skipped while halted or while the last run is in flight; `signal` aborts on Stop all. Errors are logged. */
  jobs?: { id: string; every: number; run(ctx: Ctx, signal: AbortSignal): Promise<void> }[]
  /**
   * Per-turn routing for an owner (`initiator: 'user'`) message. First defined `turnModel` / `preface` / `note` across plugins wins.
   * Asked of every registered plugin, enabled or not (as the voice routing always was). `busy` = a turn is live or the message is being steered into one.
   * `turnModel` runs this turn on another model; `preface` and `note` are extra text blocks (preface, then the note) in the turn's user message.
   * A `turnModel` turn that calls a non-`endsTurn` tool is handed back to the Bot's model and audited as `<pluginId>.escalated`.
   * `from`, `scripted` and `wrapAs` say the text is not the owner's own typing: a hook that reads it as a command must check them.
   */
  turnRoute?(ctx: Ctx, t: { agent: Agent; req: SendPromptRequest & { from?: BotFrom; scripted?: boolean; wrapAs?: string }; initiator: Initiator; busy: boolean }): { turnModel?: string; preface?: string; note?: string } | undefined
  /** What this plugin's Ctx may expose. Declarative only for now; never includes a settings:safety capability. A tool with a static host_* surface must list 'host_shell' (checked at boot). */
  capabilities?: Capability[]
  /**
   * Risk metadata the gate reads. It can only TIGHTEN: the kernel unions it with its own classification and nothing here removes a floor, taint or surface.
   * Deliberately no 'account' floor (a new kernel category, undecided).
   */
  risk?: {
    outbound?: string[]
    untrusted?: string[]
    /** Tool -> source of untrusted content its result may carry (undefined = none). A returned source taints the turn. Union only: it sees just the output, so it can add taint, never clear it. */
    untrustedFrom?: Record<string, (output: string) => string | undefined>
    destructive?: string[]
    /** Tools that accept only Ask or Block: a stored Allow reads back as Ask, and the owner's route refuses to store Allow. */
    noAllow?: string[]
    /** Tool -> extra Skip floors; the kernel's own floor wins and the first entry is the plugin floor. */
    floors?: Partial<Record<string, SkipFloor[]>>
    /** Typed only. The kernel keeps reading `ToolDef.surface`: a plugin-supplied surface could replace a stricter one. */
    surface?: Record<string, Surface>
  }
  /** Lifecycle hooks (migrate -> start -> booted -> enable/disable -> halt -> stop); nothing calls them yet. `agentId` set = one Bot, unset = the whole plugin. */
  enable?(ctx: Ctx, agentId?: string): void
  disable?(ctx: Ctx, agentId?: string): void
  /** Which client modules render this plugin: a desktop module name, and whether iOS uses the generic card or a bespoke one. Metadata only. */
  client?: { desktop?: string; ios?: 'generic' | 'bespoke' }
  /** A Bot finished a turn in its own chat (not a quiet run). `text` is its final reply ('' when it said nothing). Errors are logged, not fatal. */
  turnDone?(ctx: Ctx, e: TurnDone): void
  /** A turn ended on an error card (a thrown failure, a halt, a refusal or a cut-off), never a Stop and never a quiet run (those fail their task or routine). Asked of every registered plugin. Sync; errors are logged, not fatal. `turnDone` may still follow for the same `messageId`. */
  turnFailed?(ctx: Ctx, e: TurnFailed): void
  /**
   * Every boot, idempotent; errors are logged, not fatal. May return a Promise: recover() awaits it (sequentially) before the scheduler starts.
   * Stored data only. Work that calls a model or settles something outside goes in `ctx.boot.afterHold(...)`: a server on hold, or a check of a copy, has migrated but starts nothing.
   */
  migrate?(ctx: Ctx): void | Promise<void>
  /**
   * Items of this plugin in an owner's Trash (a Bot's; `shared` = a shared folder's), listed beside the deleted files (`/api/files/trash`) and restored or purged from there.
   * `tid` must not collide with another plugin's (use the item's own id). `restore` and `purge` return false for a tid that is not this plugin's.
   * The plugin purges its own expired items (TRASH_DAYS).
   */
  trash?: {
    list(ctx: Ctx, owner: { id: string; shared: boolean }): TrashItem[]
    restore(ctx: Ctx, owner: { id: string; shared: boolean }, tid: string): boolean
    purge(ctx: Ctx, owner: { id: string; shared: boolean }, tid: string): boolean
  }
  /** What this plugin holds that belongs in the Library. `text` (never sent to the client) is searched along with the title. */
  library?(ctx: Ctx, q: { agentId?: string }): (LibraryItem & { text?: string })[]
  /** Hits for the ⌘K palette; `q` is trimmed and non-empty. Errors are logged, not fatal. */
  search?(ctx: Ctx, q: string): SearchHit[] | Promise<SearchHit[]>
  /** The owner has `ref` open beside this Bot's chat: a one-line note for the message (undefined = not this plugin's, or not the Bot's). */
  viewing?(ctx: Ctx, agent: Agent, ref: ViewingRef): string | undefined
  /** Validates and returns the plugin's own fields of an incoming `viewing` ref (http parses only kind/id/version/url/title itself; `raw` carries the rest, untrusted). Throw `HttpError(400)` on bad input; return undefined for a ref that is not yours. Merged into the ref the loop sees. */
  parseViewing?(raw: Record<string, unknown>): Partial<ViewingRef> | undefined
  /** Extra blocks for the owner's message head (beside <viewing> and <notice>), for owner-started turns (never agent, routine, task or heartbeat ones). `t`/`signal` are the turn's target and abort signal; a note may wait on work (the signal ends it). Errors are logged. */
  notes?(ctx: Ctx, agent: Agent, m: { text: string; t?: Target; signal?: AbortSignal; voice?: boolean; files?: boolean; /** The text was typed by the owner: not a Bot message or wrapped payload. */ owner?: boolean; /** The owner's message entry id. */ messageId?: string }, has: (tool: string) => boolean): Promise<{ text: string; items?: ManifestItem[] } | undefined>
  /** `notes` for a turn that starts because background work ended or stalled (a job, a worker, a coding session: sent with `reportsWork`), whose text is `m.text`. Not for other task turns (the owner's Retry of a job, an app notice). Asked as that turn begins: the result may have waited behind a long turn, so what is true now belongs here, not in the message. Sync; errors are logged. */
  wakeNotes?(ctx: Ctx, agent: Agent, m: { text: string; t: Target }): { text: string; items?: ManifestItem[] } | undefined
  /** Plugins and skills that follow this plugin when a Bot turns it on or off (a package's MCP servers and skills). */
  bundle?(ctx: Ctx): { plugins?: string[]; skills?: string[] }
  /** A prompt names uploaded attachments: check they belong to the Bot and are unsent, mark them sent, return their refs. Throws HttpError(400). */
  claimAttachments?(ctx: Ctx, agentId: string, ids: string[], sessionId: string): AttachmentRef[]
  /** The owner's inline pictures (pasted or dropped, base64) in a prompt: also store what can be stored as already-sent attachments and return their refs. The images stay inline in the message. Sync; must never throw. */
  claimImages?(ctx: Ctx, agentId: string, images: ImageInput[], sessionId: string): AttachmentRef[]
  /**
   * Model-ready content for a turn's attachments. `native` goes to the model request for this turn only (it may hold blocks, like a
   * PDF `document`, that only some models read); `history` is what is stored and replayed. `caps.documents`: the model reads PDFs natively.
   */
  attachments?(ctx: Ctx, refs: AttachmentRef[], caps: { documents: boolean; computer?: boolean }): Promise<{ native: ContentBlock[]; history: ContentBlock[] }>
  /** The owner replied in chat while a turn was running: close any card of yours the turn was waiting on (never approve). */
  onSteer?(ctx: Ctx, t: { agentId: string; sessionId: string; /** Start of the steered turn: leave older cards alone. */ since: number; /** The steering message (absent when the caller has none). */ messageId?: string; text?: string }): void
  /** The owner pressed Stop on a running chat. Sync; errors are logged, never fatal. */
  /**
   * A background task (subagent, shell job, build) started, ended or stalled, in the Bot's current chat. Sync; errors are logged.
   * On `finished`/`failed`/`stalled` a returned line rides on the message that wakes the Bot, so a plugin can tell the model what it changed because of it (how things stand when it reads that: `wakeNotes`).
   */
  taskEvent?(ctx: Ctx, e: TaskEvent): string | void
  onInterrupt?(ctx: Ctx, t: { agentId: string; sessionId: string; /** The Bot-to-Bot messages dropped from the stopped run's queue (their senders are still waiting). */ dropped?: BotFrom[] }): void
  onAgentDelete?(ctx: Ctx, agentId: string): void | Promise<void>
  /**
   * What this plugin's data needs but the data folder does not hold (a key in the OS keychain), as named text values. A backup keeps them sealed inside its encrypted
   * snapshot and hands each plugin back only its own. Undefined when there is nothing to keep. Throw, in plain words for the owner and never with a value in them, when
   * there is something but it cannot be read now: the backup is still made and says so. Call `note` with one such line when the values can be read but will not open all of
   * this plugin's data. Never create a value here, and never put one in a file or a log.
   */
  backupSecrets?(ctx: Ctx, note: (line: string) => void): Record<string, string> | undefined | Promise<Record<string, string> | undefined>
  /**
   * A backup was just restored into `targetRoot`, a folder no server runs from yet. `values` is what `backupSecrets` returned for it; undefined when the backup holds none
   * (it is older than these hooks, or there was nothing to keep). Keep them where a server started on that folder will look: never in the folder, and never over a different
   * value that is already there. Return one plain line for the owner when some of this plugin's data in that folder will not open.
   */
  restoreSecrets?(ctx: Ctx, targetRoot: string, values: Record<string, string> | undefined): string | undefined | Promise<string | undefined>
  /**
   * The owner has the next start open another data folder in place of this one (an earlier backup, or the data used before it). Return what must also hold there though it happened here, such as a
   * device that was removed: as JSON, with no secret in it. It is kept in a file in the home folder until then. Undefined when there is nothing. Call `tellNext` (datafolder.ts) when there is more to say later.
   */
  handOver?(ctx: Ctx): unknown
  /** This data was just opened in place of other data. `told` is what this plugin's `handOver` returned there. Runs before `migrate` and before anything is served; a throw ends the switch, and the earlier data is opened again. */
  takeOver?(ctx: Ctx, told: unknown): void | Promise<void>
  /** Start fresh cut this chat's history (session `sessionId`, and its derived sessions `<sessionId>:<guest>`): drop state that pointed into it. */
  onChatCut?(ctx: Ctx, agentId: string, sessionId: string): void
  /** A routine was deleted (any path). Sync; errors are logged, never fatal. */
  onRoutineRemove?(ctx: Ctx, routineId: string): void
  /** This routine belongs to a record of yours (the canvas it refreshes, the goal it checks) and means nothing without it: it is never copied to another Bot or written into a Bot file. */
  ownsRoutine?(ctx: Ctx, routineId: string): boolean
  /** The owner finished first-run setup (once per data root, not for installs that were already onboarded). Not awaited; errors are logged, never fatal. */
  onOnboardingComplete?(ctx: Ctx): void | Promise<void>
  /** The owner created a Bot (API or an accepted suggestion; not the main Bot, not an internal create). Not awaited by the request; errors are logged, never fatal. */
  onAgentCreate?(ctx: Ctx, agent: Agent, input: AgentInput): void | Promise<void>
  /**
   * The owner duplicated `from` as `to`: carry over this plugin's own settings for that Bot (which accounts it may use, where it runs). Never a login, a grant, a chat or a memory.
   * Runs before `to` can do anything. Sync; a throw undoes the copy, so a limit that could not be carried over never leaves the new Bot looser than the old one.
   */
  onAgentCopy?(ctx: Ctx, from: Agent, to: Agent): void
  /** Host folders to mount read-write into this Bot's box (created if missing). Read when the box is made; a box made without one is replaced when idle. */
  boxMounts?(ctx: Ctx, agentId: string): { host: string; dest: string }[]
  /** Delete what came from `sourcePluginId`; return the count. */
  purgeSource?(ctx: Ctx, sourcePluginId: string): number | Promise<number>
  /** Start or finish a connection flow (`POST /api/apps/:id/connect`; the body is passed through). */
  connect?(ctx: Ctx, input: Record<string, unknown>): Promise<ConnectStep>
  /** Revoke and forget credentials only; core then calls `purgeSource(id)` and audits. */
  disconnect?(ctx: Ctx): Promise<void>
  /** Its `routes` serve `POST /api/apps/:id/connect` and `/disconnect` themselves (an answer `ConnectStep` cannot express): core passes those on instead of refusing. */
  ownConnectRoutes?: true
  /** Shown in Apps (e.g. the signed-in address). */
  account?(ctx: Ctx): { label: string } | undefined
  /** Whether the service answered at the last connect (absent = unknown, counts as reachable). Shown as `reachable` on the Apps row. */
  reach?(ctx: Ctx): { ok: boolean; cls?: string } | undefined
  /** A run ended (fire-and-forget: never awaited by the loop, errors logged). Stop = a turn ended; Interrupt = it was aborted (Stop, stop-this-reply, halt); SubagentStop = a worker/subagent turn (`child`) ended. */
  runEvent?(ctx: Ctx, e: RunEvent): void | Promise<void>
  /**
   * After a (non-quiet) conversation turn ends, with the turn's closing text and start time: look at what the turn left behind
   * (a card, a note). Runs before the Bot goes idle; errors are logged, never fatal.
   */
  turnEnd?(ctx: Ctx, t: Target, turn: TurnState, info: { finalText: string; startedAt: number; signal: AbortSignal; /** How a turn that ran tools ended (outcome.ts); absent for plain chat. */ outcome?: Outcome; outcomeReasons?: string[] }): Promise<void>
  /**
   * A step boundary: a tool round of an owner-visible turn just finished (never mid-tool-call) and its results are about to go back to the model.
   * The plugin may wait here (hold the run; end the wait when `signal` aborts, which is how Stop works) and may return `notes`: text that rides in the same
   * user message as the tool results, so the model follows it from its next step. Runs before the owner's steered messages are read, so a message sent
   * while held is included. Not called for subagents or quiet runs. Errors are logged, never fatal.
   */
  stepBoundary?(ctx: Ctx, t: Target, info: { round: number; signal: AbortSignal; /** When this turn started (ms). */ since: number }): Promise<{ notes?: string[] } | void>
  /** Sync, just before the turn's outcome is fixed: what only this plugin knows (open plan items, a passed check). Errors are logged and ignored. */
  outcomeHints?(ctx: Ctx, t: Target, turn: TurnState): OutcomeHints | undefined
  /**
   * Notices. A plugin posts what is waiting on the owner (or just worth saying) with `ctx.inbox.publish(...)`: it lands as a card in the Bot's
   * main chat. `ctx.inbox.retract(id)` closes it once it is not (a future `message_bot` cc-to-owner and the concierge's "waiting on you" items post the same way).
   * `act` runs an inline action button through the plugin's normal path (same policy and audit as the full card); throw HttpError to refuse.
   */
  inbox?: {
    act?(ctx: Ctx, item: InboxItem, action: InboxAction): Promise<void>
    /**
     * Called once per boot (after `start`): return every item of yours that is still waiting on the owner. Core re-publishes them and
     * retracts any actionable item of this plugin that is not returned (stale after a restart, a crash or a missed event).
     */
    reconcile?(ctx: Ctx): InboxPublish[]
    /**
     * Built-in plugins only (ignored for any other): how many characters of an `approval` card's summary to keep, with line breaks, so the owner
     * reads the whole command they approve. Clamped to 300..5000; the default (and every other card kind) is 300 on one line.
     */
    approvalSummaryMax?: number
  }
  /** Called by recover() after every `migrate`; the returned function stops it on shutdown. */
  start?(ctx: Ctx): () => unknown
  /** Called at the end of recover(), after the main Bot exists. */
  booted?(ctx: Ctx): void
  /**
   * Routines whose `feed` is this plugin's id get this text appended to their prompt (as data, not instructions) on every run, scheduled or Run now.
   * The plugin gathers deterministically; the routine's own prompt, which the owner can edit, only says what to do with it.
   * Return null when there is nothing to say: the run is skipped without a model call. A throw is a failed run.
   */
  routineFeed?(ctx: Ctx, routine: Routine, now: number): Promise<string | null>
  /** Boot resume (P6): true holds this Bot's interrupted turn or plan continuation (queued messages still restore); `ctx.loop.resumeHeld(agent.id)` runs it later. Errors count as no hold. */
  holdResume?(ctx: Ctx, agent: Agent, info: { source: Initiator; kind: 'turn' | 'plan' }): boolean
  /**
   * Called before core runs a semantic (vector) search: if this plugin's search engine is not warm, start warming it and return true; core then skips the semantic search this time.
   * Asked of every registered plugin, enabled or not (as the direct call always was); a throw counts as warm (not cold).
   */
  engineCold?(ctx: Ctx): boolean
  /**
   * The owner accepted a suggestion card of a kind this plugin owns (a group, a profile, ...): carry it out as an owner action and return its result, or undefined when the kind is not this plugin's.
   * First plugin to return wins; asked of every registered plugin, enabled or not. A throw (HttpError) is the accept's own error and is not swallowed. `memberIds` are the card's member ids, `new:` names already resolved to Bot ids (group kinds only).
   */
  performSuggestion?(ctx: Ctx, s: { payload: SuggestionPayload; bot: Agent; memberIds: string[] }): { result: Record<string, unknown>; detail: string } | undefined
}

export interface TurnDone {
  agentId: string
  /** The model session the turn ran in: a chat of the Bot, a thread a plugin drives, or the parallel request's own (its messages are in the chat, its session is not). */
  sessionId: string
  source: Initiator
  text: string
  /** The message that started the turn. */
  messageId: string
  messageText: string
  /** Every message the turn read, when there were more than that one: those waiting with it, and those the owner typed into it while it ran. */
  read?: string[]
  mentions?: MentionChip[]
  from?: BotFrom
  /** Untrusted sources the turn had read: whatever it hands on (a reply, an invite) starts tainted. */
  sources?: string[]
  /** What the chat read in earlier turns (the chat taint latch): a reply handed on from this chat is tainted by it too. */
  chatSources?: string[]
  /** How a turn that ran tools ended (outcome.ts); absent for plain chat. */
  outcome?: Outcome
  outcomeReasons?: string[]
  /** Names of the tool calls that finished OK this turn, in order; absent for plain chat. */
  tools?: string[]
}
export interface TaskEvent {
  event: 'started' | 'finished' | 'failed' | 'cancelled' | 'stalled'
  task: Task
  /** No wake message follows. Whoever started the task already has this result (a worker the Bot waited for), or the task's own plugin reports it. */
  told?: true
  /** `failed` only: just this turn of the task failed and the task goes on (`task.status` is still 'running', its result is this turn's). Each turn is reported once. */
  turn?: string
  /** The end of the task's log, when the task ended with no result of its own (`task.result` is then the wake message's text). */
  printed?: string
}
export interface TurnFailed {
  /** The chat the error card was posted in. */
  agentId: string
  sessionId: string
  /** It is the Bot's own open chat (not a thread a plugin drives, not a side turn): the only kind `ctx.loop.retryUnanswered` runs again. */
  own: boolean
  /** The Bot whose turn it was, when that is not the chat's own Bot (one that was invited into it). */
  author?: string
  /** Whose message it was. An owner message that was run again with nobody there is still 'user', though that run was a task turn. */
  source: Initiator
  /** The card's words (already safe to show) and its code ('overloaded', 'network', 'timeout', 'rate_limited', 'auth', 'config', 'halted', 'refusal', ...). */
  message: string
  code?: string
  /** The message that started the turn; absent on a resumed turn. */
  messageId?: string
  /** A plugin wrote the message on the owner's behalf: it never gets the rights of words the owner typed, also when it is run again (`retryUnanswered`). */
  scripted?: true
  /** Messages in the model history when it failed: `retryUnanswered` runs only while this is unchanged. */
  history: number
}
export interface ThreadDriver {
  /** Does this id name a thread this plugin runs? */
  owns(ctx: Ctx, id: string): boolean
  /** The owner (or another Bot) posts to the thread. */
  send(ctx: Ctx, req: SendPromptRequest & { initiator?: Initiator; from?: BotFrom; inheritSources?: string[] }): Promise<SendPromptResponse>
  /** Stop everything in flight in the thread; true when something was. */
  interrupt(ctx: Ctx, id: string): boolean
  /** Kill switch. */
  interruptAll?(ctx: Ctx): void
}

export type WidgetEntry = Entry & { body: Extract<EntryBody, { kind: 'widget' }> }
export interface WidgetAction {
  /** The declared owner input; anything else the client sends is dropped. */
  input?: Record<string, { type: 'string' | 'boolean'; max?: number; enum?: string[] }>
  /** One of this plugin's tools. Policy, audit and the tool_call card apply (runOwnerTool). */
  tool?: string
  /** Builds the tool input from the STORED data plus validated owner input. Never from raw client input. */
  toInput?(data: any, input: Record<string, unknown>): Record<string, unknown>
  /** Custom handler when no single tool fits. `runTool` is runOwnerTool for this plugin, so it never bypasses policy. Returns a patch for the entry. */
  run?(ctx: Ctx, w: WidgetEntry, input: Record<string, unknown>, runTool: (tool: string, input: Record<string, unknown>, trusted?: Record<string, unknown>) => Promise<string>): Promise<{ data?: unknown; state?: WidgetState; note?: string }>
  /** After a successful `tool`: the new state and note. */
  done?: { state: WidgetState; note: string }
  /** Home device only: a paired device's click gets 403, and so does a caller with no principal (inbox). */
  ownerOnly?: boolean
  /** Destructive or external: the card asks for a second click. The server does not require it; the UI does. */
  confirm?: boolean
}
export interface WidgetType {
  /** Throws on bad data. Called on post and again on every action. */
  parse(data: unknown): unknown
  actions: Record<string, WidgetAction>
}

/** Surface for outbound tools that declare none. */
export const OUTBOUND_SURFACE: Surface = 'outbound'
/** Surface for `write: true` tools (and any tool the owner set to Ask) that declare none. */
export const WRITES_SURFACE: Surface = 'writes'
export const serverToolName = (p: ToolParam): string => (p as { name: string }).name

/** Tool names the gate treats as outbound: the manifest's own list plus the plugin's `risk.outbound` (union only). */
export const outboundOf = (m: Pick<PluginManifest, 'outbound' | 'risk'>): string[] => (m.risk?.outbound?.length ? [...m.outbound, ...m.risk.outbound] : m.outbound)
/** Tool names whose results taint the turn: `untrusted` plus `risk.untrusted` (union only). */
export const untrustedOf = (m: Pick<PluginManifest, 'untrusted' | 'risk'>): string[] => [...(m.untrusted ?? []), ...(m.risk?.untrusted ?? [])]

/** The only built-ins whose tools may define `skipApproval` (it waives the owner's card). Packages and MCP servers are built without it; anything else fails at boot. */
export { SKIP_APPROVAL_PLUGINS } from './skipapproval.js'
