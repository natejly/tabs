import type { Agent, ConnectStep, PluginManifestDto, ProviderId, Surface } from '@grokbot/protocol'
import type { Hono } from 'hono'
import type { ToolParam } from '../claude.js'
import type { Ctx } from '../ctx.js'
import type { ToolDef } from '../tools/types.js'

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
  /** Persona text, only when the turn has one of this plugin's tools. */
  guide?: string
  /** Own system block(s) after the persona (omit to add none). */
  context?(ctx: Ctx, agent: Agent, has: (tool: string) => boolean): string | string[] | undefined
  /** Every boot, idempotent; errors are logged, not fatal. May return a Promise: recover() awaits it (sequentially) before the scheduler starts. */
  migrate?(ctx: Ctx): void | Promise<void>
  /** Plugins and skills that follow this plugin when a Bot turns it on or off (a package's MCP servers and skills). */
  bundle?(ctx: Ctx): { plugins?: string[]; skills?: string[] }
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

/** Surface for outbound tools that declare none. */
export const OUTBOUND_SURFACE: Surface = 'outbound'
/** Surface for `write: true` tools (and any tool the owner set to Ask) that declare none. */
export const WRITES_SURFACE: Surface = 'writes'
export const serverToolName = (p: ToolParam): string => (p as { name: string }).name
