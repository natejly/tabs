import type { Entry, InboxAction, InboxPublish } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import type { PluginManifest, WidgetEntry } from '../types.js'
import { runWidgetAction, WIDGET_DONE } from './widgets.js'

const widgetItem = (w: WidgetEntry): InboxPublish => {
  const d = w.body.data as { title: string; body?: string; options?: { id: string; label: string }[]; label?: string }
  // Only choice and confirm are answerable inline; questions and plan have no confirm/decline, so they open the chat. Omit the key (a [] is truthy and would hide "Open to review").
  const actions: InboxAction[] | undefined = w.body.type === 'core.choice' && d.options
    ? d.options.map((o) => ({ id: `answer:${o.id}`, label: o.label, input: { option: o.id } }))
    : w.body.type === 'core.confirm' ? [{ id: 'confirm', label: d.label ?? 'Yes', style: 'primary' }, { id: 'decline', label: 'No' }] : undefined
  return {
    id: `widget:${w.entryId}`, pluginId: 'core', agentId: w.authorAgentId ?? w.agentId, kind: 'question', title: d.title, summary: d.body ?? '',
    actionable: true, href: `chat/${w.agentId}?entry=${w.entryId}`, ...(actions ? { actions } : {}), createdAt: w.createdAt,
  }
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
    if (e.body.state === 'active') ctx.inbox.publish(widgetItem(e as WidgetEntry))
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
      if (!ctx.approvals.resolve(id, action.id === 'deny' ? 'deny' : action.id === 'always-chat' ? 'always-chat' : 'allow-once', undefined, undefined, item.actionHash)) throw new HttpError(409, 'No longer waiting')
    } else if (kind === 'widget') {
      try { await runWidgetAction(ctx, id, action.id.split(':')[0]!, action.input) } catch (e) {
        if (!(e instanceof HttpError && e.status === 409 && e.message === WIDGET_DONE)) throw e // answered on the card a moment ago: same result
      }
    } else if (kind === 'suggestion') ctx.suggestions.dismiss(id)
    else throw new HttpError(400, 'Unknown item')
  },
  /** Still-waiting ask_owner cards and open suggestions; approvals are in-memory waiters, so none survive a restart. */
  reconcile(ctx) {
    const cards = ctx.tx.activeWidgets('core').map((w) => widgetItem(w as WidgetEntry))
    const sugg = ctx.suggestions.list(undefined, 'open').map((s): InboxPublish => ({
      id: `suggestion:${s.id}`, pluginId: 'core', agentId: s.agentId, kind: 'question', title: s.title, summary: s.reason, actionable: true,
      href: `chat/${s.transcriptAgentId}?entry=${s.entryId}`, actions: [{ id: 'dismiss', label: 'Dismiss' }], createdAt: s.createdAt,
    }))
    return [...cards, ...sugg]
  },
}
