import { log } from './log.js';
import type { Agent, ManifestItem } from '@boathouse/protocol'
import type { TurnRequest } from './claude.js'
import type { Ctx } from './ctx.js'
import { kvGet, kvSet } from './db.js'
import { addItems } from './plugins/manifest.js'
import type { Snapshot } from './snapshot.js'
import { errMsg } from './util.js'

/** Generic per-turn plugin hooks (`turnAgent`, `injected`, `opened`, `onRequest`). A failing plugin is logged and skipped. */
const each = <T>(ctx: Ctx, agent: Agent | undefined, fn: (m: ReturnType<Ctx['plugins']['list']>[number]) => T | undefined, only?: string): T[] =>
  ctx.plugins.list().flatMap((m) => {
    if (ctx.plugins.isOff(m.id) || (only && m.id !== only) || (agent && !ctx.plugins.idsFor(agent).includes(m.id))) return []
    try { const r = fn(m); return r === undefined ? [] : [r] } catch (e) { log.error('plugin', `[plugin ${m.id}] hook failed: ${errMsg(e)}`); return [] }
  })

/** The Bot as this chat sees it (per-chat overrides). Plugins need not be enabled for the Bot: a chat setting is not a capability. */
export function agentForTurn(ctx: Ctx, agent: Agent, sessionId: string): Agent {
  const off = ctx.plugins.offTest()
  return ctx.plugins.list().reduce((a, m) => {
    try { return off(m.id) ? a : m.turnAgent?.(ctx, a, sessionId) ?? a } catch (e) { log.error('plugin', `[plugin ${m.id}] turnAgent failed: ${errMsg(e)}`); return a }
  }, agent)
}

export async function injectedItems(ctx: Ctx, agent: Agent, snap: Snapshot, thread?: string): Promise<ManifestItem[]> {
  const failHook = (m: { id: string }) => (e: unknown): ManifestItem[] => { log.error('plugin', `[plugin ${m.id}] hook failed: ${errMsg(e)}`); return [] }
  return (await Promise.all(each(ctx, agent, (m) => m.injected && Promise.resolve(m.injected(ctx, agent, (t) => snap.owner.has(t), thread)).catch(failHook(m))))).flat()
}

/** What a finished tool call opened, asked of the plugin that owns the tool. */
export function openedItems(ctx: Ctx, agent: Agent, snap: Snapshot, tool: string, input: Record<string, unknown>, output: string): ManifestItem[] {
  const owner = snap.owner.get(tool)
  return owner ? each(ctx, undefined, (m) => m.opened?.(ctx, agent, tool, input, output), owner).flat() : []
}

export function notifyRequest(ctx: Ctx, info: { agentId: string; sessionId: string; request: TurnRequest }): void {
  each(ctx, undefined, (m) => { m.onRequest?.(ctx, info); return undefined })
}

export const manifestKey = (session: string): string => `lastManifest:${session}`
export function saveManifest(ctx: Ctx, session: string, items: ManifestItem[]): void {
  const turn: ManifestItem[] = []
  addItems(turn, items)
  kvSet(ctx.db, manifestKey(session), JSON.stringify(turn))
}
export function loadManifest(ctx: Ctx, session: string): ManifestItem[] {
  try { const v: unknown = JSON.parse(kvGet(ctx.db, manifestKey(session)) ?? '[]'); return Array.isArray(v) ? (v as ManifestItem[]) : [] } catch { return [] }
}
