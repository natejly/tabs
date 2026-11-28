import crypto from 'node:crypto'
import type { CardModel } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { Target } from '../../tools/types.js'
import type { PluginManifest, WidgetEntry, WidgetType } from '../types.js'
import { CORE_PLUGIN } from '@boathouse/protocol'

/**
 * The one Connect card: the app's name, a sentence of what is missing (the plugin's own status hint) and one button that opens its
 * connect flow. Generic: it knows a plugin only by id, name, status and connect descriptor. One card per Bot chat and plugin.
 */
export const CONNECT = 'core.connect'
export interface ConnectData {
  pluginId: string
  name: string
  hint?: string
  /** The plugin is not on for this Bot yet: the button turns it on first, then opens the connect flow. */
  enable?: boolean
  connected?: boolean
}

const parse = (v: unknown): ConnectData => {
  const d = v as ConnectData
  if (!d || typeof d !== 'object' || typeof d.pluginId !== 'string' || typeof d.name !== 'string') throw new Error('Not a connect card')
  return d
}

const entryId = (t: Pick<Target, 'tAgentId' | 'tSessionId'>, pluginId: string) => `cc-${crypto.createHash('sha1').update(`${t.tAgentId}|${t.tSessionId}|${pluginId}`).digest('hex').slice(0, 24)}`
const fallback = (d: ConnectData) => (d.connected ? `${d.name} is connected.` : `${d.name} needs connecting${d.hint ? `: ${d.hint}` : ''}. Open Connect to set it up.`).slice(0, 300)

/** Post the card for `m`, or refresh the one already in this chat (back to waiting when the connection lapsed again). */
export function postConnectCard(ctx: Ctx, t: Pick<Target, 'tAgentId' | 'tSessionId' | 'author'>, m: PluginManifest, enable = false): WidgetEntry {
  const st = ctx.plugins.status(m)
  const data: ConnectData = { pluginId: m.id, name: m.name, ...(st.state === 'needs_connection' && st.hint ? { hint: st.hint.slice(0, 200) } : {}), ...(enable ? { enable: true } : {}) }
  const id = entryId(t, m.id)
  if (ctx.tx.get(id)) return ctx.tx.update(id, { data, fallback: fallback(data), state: 'active', note: undefined } as never) as WidgetEntry
  return ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'widget', pluginId: CORE_PLUGIN, type: CONNECT, data, fallback: fallback(data), state: 'active' }, t.author, id) as WidgetEntry
}

/** Owner-visible text for the model after the card is up. */
export const SHOWN = (name: string): string => `The owner has been shown a Connect card for ${name} in the chat. Say one short line pointing at it; do not paste links or setup steps.`

/** Boot-free sweep: cards whose plugin is now ready (and on for the Bot) turn into "connected" and lose their button. */
export function refreshConnectCards(ctx: Ctx): void {
  for (const e of ctx.tx.activeWidgets(CORE_PLUGIN)) {
    if (e.body.kind !== 'widget' || e.body.type !== CONNECT) continue
    const d = parse(e.body.data)
    const m = ctx.plugins.get(d.pluginId)
    const bot = ctx.agents.get(e.agentId)
    if (!m || ctx.plugins.status(m).state !== 'ready') continue
    if (d.enable && bot && !ctx.plugins.idsFor(bot).includes(m.id)) continue // ready, but still waiting for the tap that turns it on
    ctx.tx.update(e.entryId, { data: { ...d, connected: true, hint: undefined, enable: undefined }, fallback: fallback({ ...d, connected: true }), state: 'done', note: 'Connected' } as never)
  }
}

export const connectWidgets: Record<string, WidgetType> = {
  [CONNECT]: {
    parse,
    actions: {
      // First use of an app the Bot does not have yet: turn it on for this Bot (the same change accepting its suggestion makes).
      enable: {
        ownerOnly: true,
        async run(ctx, w) {
          const d = parse(w.body.data)
          const m = ctx.plugins.get(d.pluginId)
          const bot = ctx.agents.get(w.agentId)
          if (!m || !bot) throw new Error('That app is no longer available')
          ctx.agents.update(bot.id, { plugins: [...new Set([...ctx.plugins.idsFor(bot), m.id])] })
          ctx.audit.log('connect_card_enable', bot.id, { pluginId: m.id })
          if (ctx.plugins.status(m).state === 'ready') return { data: { ...d, enable: undefined, hint: undefined, connected: true }, state: 'done', note: 'Connected' }
          return { data: { ...d, enable: undefined }, state: 'active' }
        },
      },
    },
  },
}

export const connectCards: NonNullable<PluginManifest['cards']> = {
  [CONNECT]: {
    model(data): CardModel {
      const d = parse(data)
      return { title: d.connected ? `${d.name} is connected` : `Connect ${d.name}`, lines: d.connected ? [] : [d.hint || `${d.name} needs connecting.`], rows: [], actions: [] }
    },
  },
}

/**
 * The core plugin's `connectPrompt`: an app that still needs connecting (not on for this Bot yet, or on but lapsed) gets one Connect card instead of
 * a two-step suggestion. Returns the text for the model, or undefined when the app needs no connecting (the normal path applies).
 */
export function offerConnect(ctx: Ctx, t: Target, m: PluginManifest, o: { source: string; suggest?: boolean }): string | undefined {
  if (o.source !== 'user') return undefined // nothing unprompted: a routine or heartbeat never puts a Connect card in front of the owner
  const enable = !ctx.plugins.idsFor(t.agent).includes(m.id)
  if (m.id === CORE_PLUGIN || (o.suggest && m.suggestable === false) || ctx.plugins.status(m).state !== 'needs_connection') return undefined
  postConnectCard(ctx, t, m, enable)
  return SHOWN(m.name)
}
