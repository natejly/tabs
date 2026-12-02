import type { CardModel, InboxAction, InboxItem } from '@boathouse/protocol'
import { HttpError } from '../../util.js'
import type { PluginManifest, WidgetAction, WidgetType } from '../types.js'

/** What a notice card stores: the published item minus routing, plus whether it was closed (retracted or acted on). */
export type NoticeData = Omit<InboxItem, 'agentId' | 'href'> & { closed?: boolean }
export const NOTICE = 'core.notice'

const parse = (v: unknown): NoticeData => {
  const d = v as NoticeData
  if (!d || typeof d !== 'object' || typeof d.id !== 'string' || typeof d.title !== 'string') throw new Error('Not a notice')
  return d
}

/**
 * Inline actions of a notice run the owning plugin's `manifest.inbox.act` (idempotent: runWidgetAction refuses a card that is no longer
 * active, so a second tap never reaches the plugin). ownerOnly actions are a separate widget action so the route's 403 check applies.
 */
const run = (owner: boolean): WidgetAction => ({
  ownerOnly: owner || undefined,
  input: { action: { type: 'string', max: 100 } },
  async run(ctx, w, input) {
    const d = parse(w.body.data)
    const action: InboxAction | undefined = d.actions?.find((a) => a.id === input.action)
    if (!action) throw new HttpError(400, 'Not an action of this notice')
    if (!!action.ownerOnly !== owner) throw new HttpError(403, 'Only the home device can do that')
    const act = ctx.plugins.get(d.pluginId)?.inbox?.act
    if (!act) throw new HttpError(404, 'The app that posted this cannot act on it')
    await act(ctx, { ...d, agentId: w.agentId, href: `chat/${w.agentId}?entry=${w.entryId}`, createdAt: w.createdAt }, action)
    ctx.audit.log('inbox_action', w.agentId, { id: d.id, action: action.id, pluginId: d.pluginId })
    return { data: { ...d, closed: true }, state: 'done', note: action.label }
  },
})

export const noticeWidgets: Record<string, WidgetType> = { [NOTICE]: { parse, actions: { act: run(false), 'act-owner': run(true) } } }

/** Portable card for iOS and other generic clients. In-app `navigate` links need the desktop, so they are left off. */
export const noticeCards: NonNullable<PluginManifest['cards']> = {
  [NOTICE]: {
    model(data, state): CardModel {
      const d = parse(data)
      return {
        title: d.title, lines: d.summary ? [d.summary] : [], rows: [],
        actions: state === 'active' ? (d.actions ?? []).filter((a) => !a.navigate).map((a) => ({ label: a.label, action: a.ownerOnly ? 'act-owner' : 'act', input: { action: a.id }, primary: a.style === 'primary', ...(a.url ? { url: a.url } : {}) })) : [],
      }
    },
  },
}
