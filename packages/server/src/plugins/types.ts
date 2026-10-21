import type { PluginManifestDto, Surface } from '@grokbot/protocol'
import type { ToolParam } from '../claude.js'
import type { Ctx } from '../ctx.js'
import type { ToolDef } from '../tools/types.js'

export type PluginStatus = { state: 'ready' } | { state: 'needs_connection' } | { state: 'error'; error: string }

/**
 * P1. Built-ins are code (`plugins/<id>/index.ts` default export); `mcp:<id>` plugins are registered at runtime
 * with `ctx.plugins.register(manifest)` (or lazily through `ctx.plugins.addFactory('mcp', ...)`).
 */
export interface PluginManifest extends Omit<PluginManifestDto, 'tools'> {
  tools: ToolDef[]
  /** Anthropic server-side tools (e.g. web_search). Never deferred. */
  serverTools?: ToolParam[]
  /** Tool names whose results are untrusted content: reading one taints the turn (P5). Server tool names allowed. */
  untrusted?: string[]
  /**
   * Listed in the "not connected" index of the prompt so the Bot can suggest it. Default: true when the plugin has tools.
   * Set false for plugins that are not Bot-facing (voice).
   */
  suggestable?: boolean
  /** Runtime readiness. Default ready. `needs_connection` / `error` plugins contribute no tools. */
  status?(ctx: Ctx): PluginStatus
  /** P6: drop anything this plugin stored when it is disconnected (its own stores; generic purge handles memories/docs/outputs). */
  purge?(ctx: Ctx): void | Promise<void>
}

/** Surface for outbound tools that declare none. */
export const OUTBOUND_SURFACE: Surface = 'outbound'
export const serverToolName = (p: ToolParam): string => (p as { name: string }).name
