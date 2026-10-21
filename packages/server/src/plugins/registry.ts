import { CORE_PLUGIN } from '@grokbot/protocol'
import type { Agent, PluginInfo, PluginState } from '@grokbot/protocol'
import { serverToolName, type PluginManifest, type PluginStatus } from './types.js'
import { BUILTIN, LEGACY_PLUGINS } from './builtin.js'
import { COLLS, SCHEMA } from '../db.js'
import type { Ctx } from '../ctx.js'
import { errMsg } from '../util.js'

const tableOf = (ddl: string) => /create\s+table\s+(?:if\s+not\s+exists\s+)?["`\[]?(\w+)/i.exec(ddl)?.[1]?.toLowerCase()

/** Collect `collections`/`schema` before the DB opens; two plugins declaring one table fail loudly naming both. */
export function checkDeclarations(ms: PluginManifest[]): { colls: string[]; schema: string[] } {
  const owner = new Map<string, string>(
    [...COLLS, ...[...SCHEMA.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(\w+)/gi)].map((m) => m[1]!)].map((t) => [t.toLowerCase(), 'core'] as const),
  )
  const claim = (table: string, id: string) => {
    const prev = owner.get(table)
    if (prev !== undefined) throw new Error(`table ${table} declared by both ${prev} and ${id}`)
    owner.set(table, id)
  }
  for (const m of ms) {
    for (const c of m.collections ?? []) claim(c.toLowerCase(), m.id)
    for (const s of m.schema ?? []) {
      const t = tableOf(s)
      if (t) claim(t, m.id)
    }
  }
  return { colls: ms.flatMap((m) => m.collections ?? []), schema: ms.flatMap((m) => m.schema ?? []) }
}

type Factory = (id: string) => PluginManifest | undefined

export const toDto = (m: PluginManifest): Omit<PluginInfo, 'state' | 'error'> => ({
  id: m.id, name: m.name, icon: m.icon, version: m.version, description: m.description,
  tools: [...m.tools.map((t) => t.name), ...(m.serverTools ?? []).map(serverToolName)],
  hot: m.hot, outbound: m.outbound,
  ...(m.skills ? { skills: m.skills } : {}),
  ...(m.connection ? { connection: m.connection } : {}),
  defaultEnabled: m.defaultEnabled,
  ...(m.requires ? { requires: m.requires } : {}),
  ...(m.id === CORE_PLUGIN ? { alwaysOn: true } : {}),
})

/**
 * The plugin registry (`ctx.plugins`). Built-ins come from `builtin.ts`; Phase 2 plugins that exist only at runtime
 * (`mcp:<id>`) call `register(manifest)` when they connect and `unregister(id)` when they go away, or install a
 * lazy `addFactory('mcp', id => manifest)`.
 */
export class Plugins {
  private map = new Map<string, PluginManifest>()
  private factories = new Map<string, Factory>()
  constructor(private ctx: Ctx) {
    for (const m of BUILTIN) this.map.set(m.id, m)
  }

  register(m: PluginManifest): void {
    this.map.set(m.id, m)
  }
  unregister(id: string): void {
    this.map.delete(id)
  }
  /** Resolve unknown ids that start with `<prefix>:` through `fn` (result is cached by `register`). */
  addFactory(prefix: string, fn: Factory): void {
    this.factories.set(prefix, fn)
  }

  get(id: string): PluginManifest | undefined {
    const known = this.map.get(id)
    if (known) return known
    const f = this.factories.get(id.split(':')[0])
    const made = id.includes(':') ? f?.(id) : undefined
    if (made) this.map.set(id, made)
    return made
  }
  list(): PluginManifest[] {
    return [...this.map.values()]
  }

  /** Readiness of the plugin itself, independent of any Bot. */
  status(m: PluginManifest): PluginStatus {
    try {
      return m.status?.(this.ctx) ?? { state: 'ready' }
    } catch (e) {
      return { state: 'error', error: errMsg(e) }
    }
  }

  defaultIds(): string[] {
    return this.list().filter((m) => m.defaultEnabled).map((m) => m.id)
  }

  /** Plugin ids a Bot has turned on (`core` always; unmigrated Bots get the pre-v3 set). Unknown ids are kept so a reconnecting MCP server comes back enabled. */
  idsFor(agent: Agent): string[] {
    const ids = agent.plugins ?? LEGACY_PLUGINS
    return [CORE_PLUGIN, ...ids.filter((i) => i !== CORE_PLUGIN)]
  }

  /** Manifests that are enabled for the Bot AND ready: these contribute tools. */
  activeFor(agent: Agent): PluginManifest[] {
    return this.idsFor(agent).flatMap((id) => {
      const m = this.get(id)
      return m && this.status(m).state === 'ready' ? [m] : []
    })
  }

  info(m: PluginManifest, agent?: Agent): PluginInfo {
    const st = this.status(m)
    const on = m.id === CORE_PLUGIN || (agent ? this.idsFor(agent).includes(m.id) : false)
    const state: PluginState = st.state === 'error' ? 'error' : st.state === 'needs_connection' ? 'needs_connection' : on ? 'enabled' : 'available'
    return { ...toDto(m), state, ...(st.state === 'error' ? { error: st.error } : {}) }
  }

  /** P3: `GET /api/plugins`. */
  catalog(agent?: Agent): PluginInfo[] {
    return this.list().map((m) => this.info(m, agent))
  }

  /** P3: names for the prompt's one-line "not connected" index: plugins with tools that this Bot has not enabled. */
  notEnabled(agent: Agent): string[] {
    const on = new Set(this.idsFor(agent))
    return this.list().filter((m) => !on.has(m.id) && m.suggestable !== false && (m.tools.length || m.serverTools?.length)).map((m) => `${m.name} (${m.id})`)
  }

  /**
   * P6: revocation. Drops memories, library documents and spilled outputs tagged `source: <pluginId>`, then lets the plugin
   * clear its own stores. Phase 2 calls this when a provider/server is disconnected. The audit log keeps the record.
   */
  async purgeSource(pluginId: string): Promise<{ memories: number; documents: number; outputs: number; plugins: Record<string, number> }> {
    const { ctx } = this
    let memories = 0
    for (const m of ctx.memories.list()) if (m.source === pluginId) memories += ctx.memories.del(m.id) ? 1 : 0
    memories += ctx.mem.purgeSource(pluginId)
    let documents = 0
    for (const d of ctx.docs.list()) if (d.source === pluginId) documents += ctx.docs.del(d.id) ? 1 : 0
    const outputs = ctx.outputs.purgeSource(pluginId)
    await this.get(pluginId)?.purge?.(ctx)
    const plugins: Record<string, number> = {}
    for (const p of this.list()) {
      try { if (p.purgeSource) plugins[p.id] = p.purgeSource(ctx, pluginId) } catch (e) { console.error(`[plugin ${p.id}] purgeSource failed: ${errMsg(e)}`) }
    }
    ctx.audit.log('plugin_purged', undefined, { pluginId, memories, documents, outputs, plugins })
    return { memories, documents, outputs, plugins }
  }
}
