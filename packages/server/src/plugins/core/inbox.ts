import type { Entry, InboxAction } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import type { PluginManifest, WidgetEntry } from '../types.js'
import { runWidgetAction } from './widgets.js'

const widgetItem = (ctx: Ctx, w: WidgetEntry): void => {
  const d = w.body.data as { title: string; body?: string; options?: { id: string; label: string }[]; label?: string }
  const actions: InboxAction[] = d.options
    ? d.options.map((o) => ({ id: `answer:${o.id}`, label: o.label, input: { option: o.id } }))
    : [{ id: 'confirm', label: d.label ?? 'Yes', style: 'primary' }, { id: 'decline', label: 'No' }]
  ctx.inbox.publish({
    id: `widget:${w.entryId}`, pluginId: 'core', agentId: w.authorAgentId ?? w.agentId, kind: 'question', title: d.title, summary: d.body ?? '',
    actionable: true, href: `chat/${w.agentId}?entry=${w.entryId}`, actions, createdAt: w.createdAt,
  })
}

/**
 * Core's inbox sources that have no single code path of their own: ask_owner cards. Publishes while the card is active and
 * retracts when it leaves 'active' for any reason (answered in chat, inbox, expired). Returns the unsubscribe.
 */
export function watchWidgets(ctx: Ctx): () => void {
  return ctx.hub.subscribe((ch, p) => {
    if (ch !== 'entry') return
    const e = p as Entry
    if (e.body.kind !== 'widget' || e.body.pluginId !== 'core') return
    if (e.body.state === 'active') widgetItem(ctx, e as WidgetEntry)
    else ctx.inbox.retract(`widget:${e.entryId}`)
  })
}

/** Inline actions of core items: approvals (re-verified server-side), ask_owner cards, suggestion dismiss. */
export const coreInbox: NonNullable<PluginManifest['inbox']> = {
  async act(ctx, item, action) {
    const [kind, ...rest] = item.id.split(':')
    const id = rest.join(':')
    if (kind === 'approval') {
      if (!ctx.approvals.inlineSafe(id)) throw new HttpError(409, 'Open the card to answer this one')
      if (!ctx.approvals.resolve(id, action.id === 'deny' ? 'deny' : 'allow-once')) throw new HttpError(409, 'No longer waiting')
    } else if (kind === 'widget') await runWidgetAction(ctx, id, action.id.split(':')[0]!, action.input)
    else if (kind === 'suggestion') ctx.suggestions.dismiss(id)
    else throw new HttpError(400, 'Unknown item')
  },
}
