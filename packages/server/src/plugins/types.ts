import type { Agent, AttachmentRef, ConnectStep, Entry, EntryBody, WidgetState, PluginManifestDto, ProviderId, Surface } from '@grokbot/protocol'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Hono } from 'hono'
import type { Msg, ToolParam } from '../claude.js'
import type { Ctx } from '../ctx.js'
import type { ToolDef } from '../tools/types.js'

export type ContentBlock = Exclude<Msg['content'], string>[number]
export type PluginStatus = { state: 'ready' } | { state: 'needs_connection'; hint?: string } | { state: 'needs_review' } | { state: 'error'; error: string }

/**
 * P1. Built-ins are code (`plugins/<id>/index.ts` default export); `mcp:<id>` plugins are registered at runtime
 * with `ctx.plugins.register(manifest)` (or lazily through `ctx.plugins.addFactory('mcp', ...)`).
 */
export interface PluginManifest extends Omit<PluginManifestDto, 'tools'> {
  tools: ToolDef[]
  /** Anthropic server-side tools (e.g. web_search). Never deferred. */
  serverTools?: ToolParam[]
  /** Tools to use instead of `tools`/`serverTools` when the turn's model is not Anthropic's (Anthropic server tools do not exist there). */
  forProvider?(provider: ProviderId, ctx: Ctx): { tools?: ToolDef[]; serverTools?: ToolParam[] }
  /** Tool names whose results are untrusted content: reading one taints the turn (P5). Server tool names allowed. */
  untrusted?: string[]
  /**
   * Listed in the "not connected" index of the prompt so the Bot can suggest it. Default: true when the plugin has tools.
   * Set false for plugins that are not Bot-facing (voice).
   */
  suggestable?: boolean
  /** A runtime plugin that still needs its first connection (an MCP server a package declared): shown on Apps with a Connect button. */
  connectFirst?(ctx: Ctx): { auth: 'none' | 'bearer' } | undefined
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
  /** Raw CREATE TABLE IF NOT EXISTS statements this plugin owns. */
  schema?: string[]
  /** Mounted after the core routes, always behind owner auth (even outside /api). */
  routes?(app: Hono, ctx: Ctx): void
  /**
   * Websocket upgrades this plugin serves, matched against the request path (no query). Boot-time only, like `routes`.
   * The handler authenticates the caller itself (`makeAuthed` from http.ts) and owns the socket; a path no plugin matches is destroyed.
   */
  upgrades?(ctx: Ctx): { pattern: RegExp; handle(req: IncomingMessage, socket: Duplex, head: Buffer, match: RegExpMatchArray): void }[]
  /** Interactive cards this plugin can post (`ctx.widget`), by namespaced type ('google.email'). */
  widgets?: Record<string, WidgetType>
  /** Persona text, only when the turn has one of this plugin's tools. */
  guide?: string
  /** Own system block(s) after the persona (omit to add none). */
  context?(ctx: Ctx, agent: Agent, has: (tool: string) => boolean): string | string[] | undefined
  /** Every boot, idempotent; errors are logged, not fatal. May return a Promise: recover() awaits it (sequentially) before the scheduler starts. */
  migrate?(ctx: Ctx): void | Promise<void>
  /** Plugins and skills that follow this plugin when a Bot turns it on or off (a package's MCP servers and skills). */
  bundle?(ctx: Ctx): { plugins?: string[]; skills?: string[] }
  /** A prompt names uploaded attachments: check they belong to the Bot and are unsent, mark them sent, return their refs. Throws HttpError(400). */
  claimAttachments?(ctx: Ctx, agentId: string, ids: string[], sessionId: string): AttachmentRef[]
  /**
   * Model-ready content for a turn's attachments. `native` goes to the model request for this turn only (it may hold blocks, like a
   * PDF `document`, that only some models read); `history` is what is stored and replayed. `caps.documents`: the model reads PDFs natively.
   */
  attachments?(ctx: Ctx, refs: AttachmentRef[], caps: { documents: boolean }): Promise<{ native: ContentBlock[]; history: ContentBlock[] }>
  onAgentDelete?(ctx: Ctx, agentId: string): void
  /** Delete what came from `sourcePluginId`; return the count. */
  purgeSource?(ctx: Ctx, sourcePluginId: string): number
  /** Start or finish a connection flow (`POST /api/apps/:id/connect`; the body is passed through). */
  connect?(ctx: Ctx, input: Record<string, unknown>): Promise<ConnectStep>
  /** Revoke and forget credentials only; core then calls `purgeSource(id)` and audits. */
  disconnect?(ctx: Ctx): Promise<void>
  /** Shown in Apps (e.g. the signed-in address). */
  account?(ctx: Ctx): { label: string } | undefined
  /** Called by recover() after every `migrate`; the returned function stops it on shutdown. */
  start?(ctx: Ctx): () => void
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
  run?(ctx: Ctx, w: WidgetEntry, input: Record<string, unknown>, runTool: (tool: string, input: Record<string, unknown>) => Promise<string>): Promise<{ data?: unknown; state?: WidgetState; note?: string }>
  /** After a successful `tool`: the new state and note. */
  done?: { state: WidgetState; note: string }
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
