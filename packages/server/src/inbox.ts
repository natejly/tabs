import { log } from './log.js';
import type { InboxAction, InboxItem, InboxPublish } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { Coll } from './db.js'
import { redactSecrets } from './redact.js'
import { HttpError } from './util.js'

/**
 * "Everything waiting on the owner". Core only owns the collection, the hook and the SSE channel:
 * plugins publish/retract their own items (`ctx.inbox.publish/retract`) and run inline actions in `manifest.inbox.act`.
 */
/** The only in-app links an action may carry: connect an app, optionally one account (percent-encoded). */
export const NAVIGATE = /^connect:[a-z0-9-]+(:[A-Za-z0-9._@+%-]{1,200})?$/

/** Text from untrusted sources (email subjects, page titles) lands here: one line, no control or bidi characters, capped. */
export const clean = (s: string, max: number): string => {
  const t = s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}
const HREF = /^(chat\/[^?\s/]+(\?entry=[^\s&]+)?|usage)$/

export class Inbox {
  private coll: Coll<InboxItem>
  constructor(private ctx: Ctx) {
    this.coll = new Coll<InboxItem>(ctx.db, 'inbox')
  }

  /** The crew an item belongs to: the thread it was raised in (the link's chat id is a crew), else the Bot's home crew, else the first crew it is a member of. */
  private crewOf(p: InboxPublish): string | undefined {
    try {
      const crews = this.ctx.store<{ id: string; memberIds: string[] }>('crews')
      const chat = /^chat\/([^?\s/]+)/.exec(p.href)?.[1]
      if (chat && crews.get(chat)) return chat
      const home = this.ctx.agents.get(p.agentId)?.homeCrewId
      if (home && crews.get(home)) return home
      return crews.list().find((c) => c.memberIds.includes(p.agentId))?.id
    } catch { return undefined } // no crew plugin: items carry no crew
  }

  /** Upsert by id. A re-publish keeps read/archived/createdAt/revision, unless it names a different `revision`: then the row is unread, unarchived and new again. */
  publish(p: InboxPublish): InboxItem {
    const prev = this.coll.get(p.id)
    const crewId = p.crewId ?? this.crewOf(p)
    const bumped = !!prev && p.revision !== undefined && p.revision !== prev.revision
    const revision = p.revision ?? prev?.revision
    const item: InboxItem = {
      ...p,
      title: clean(redactSecrets(p.title), 120),
      summary: clean(redactSecrets(p.summary), 300),
      href: HREF.test(p.href) ? p.href : `chat/${p.agentId}`,
      ...(p.actions ? { actions: p.actions.slice(0, 6).map(({ url, navigate, ...a }) => ({ ...a, label: clean(a.label, 40), ...(url && url.length <= 2000 && /^https:\/\/[^\s]+$/.test(url) ? { url } : {}), ...(navigate && NAVIGATE.test(navigate) ? { navigate } : {}) })) } : {}),
      ...(crewId ? { crewId } : {}),
      ...(revision !== undefined ? { revision } : {}),
      createdAt: bumped ? p.createdAt ?? Date.now() : prev?.createdAt ?? p.createdAt ?? Date.now(),
      read: bumped ? false : prev?.read ?? false,
      archived: bumped ? false : prev?.archived ?? false,
    }
    this.coll.put(item)
    this.ctx.hub.publish('inbox', { type: 'upsert', item })
    return item
  }

  retract(id: string): void {
    if (this.coll.del(id)) this.ctx.hub.publish('inbox', { type: 'remove', id })
  }

  get = (id: string): InboxItem | undefined => this.coll.get(id)

  /** Newest first. */
  list(o: { agentId?: string; crewId?: string; includeArchived?: boolean } = {}): InboxItem[] {
    return this.coll
      .list(o.agentId)
      .filter((i) => (o.includeArchived || !i.archived) && (!o.crewId || i.crewId === o.crewId))
      .reverse()
      .sort((a, b) => b.createdAt - a.createdAt)
  }

  unread = (): number => this.coll.list().filter((i) => !i.archived && !i.read).length

  private set(id: string, patch: Partial<InboxItem>): InboxItem {
    const cur = this.coll.get(id)
    if (!cur) throw new HttpError(404, 'No such inbox item')
    const item = { ...cur, ...patch }
    this.coll.put(item)
    this.ctx.hub.publish('inbox', { type: 'upsert', item })
    return item
  }
  markRead = (id: string, read: boolean): InboxItem => this.set(id, { read })
  archive = (id: string, archived: boolean): InboxItem => this.set(id, { archived })
  markAllRead(): void {
    for (const i of this.coll.list()) if (!i.read) this.set(i.id, { read: true })
  }
  del(id: string): void {
    const cur = this.coll.get(id)
    if (!cur) throw new HttpError(404, 'No such inbox item')
    if (cur.actionable) throw new HttpError(409, 'Still waiting on you: answer it or archive it')
    this.retract(id)
  }

  /**
   * Boot: every plugin with an `inbox.reconcile` hook lists what is still waiting on the owner; those are re-published and its other
   * actionable items retracted. Items whose plugin no longer exists are retracted too. A hook that throws leaves its items alone.
   */
  reconcile(): void {
    const plugins = this.ctx.plugins
    for (const m of plugins.list()) {
      if (!m.inbox?.reconcile) continue
      try {
        const want = m.inbox.reconcile(this.ctx)
        const keep = new Set(want.map((w) => w.id))
        for (const w of want) this.publish({ ...w, pluginId: m.id })
        for (const i of this.coll.list()) if (i.pluginId === m.id && i.actionable && !keep.has(i.id)) this.retract(i.id)
      } catch (e) { log.error('inbox', `[inbox] ${m.id} reconcile failed: ${e instanceof Error ? e.message : e}`) }
    }
    for (const i of this.coll.list()) if (i.actionable && !plugins.get(i.pluginId)) this.retract(i.id)
  }

  /**
   * Run one inline action through the owning plugin's normal path. Idempotent: an item that is already gone (answered here twice,
   * or on the card, the phone, by expiry) is a no-op and returns false.
   */
  async act(id: string, actionId: string, opts?: { owner?: boolean }): Promise<boolean> {
    const item = this.coll.get(id)
    if (!item) return false
    if (!item.actionable) throw new HttpError(409, 'Nothing to do here any more')
    const action: InboxAction | undefined = item.actions?.find((a) => a.id === actionId)
    if (!action) throw new HttpError(400, 'Not an action of this item')
    if (action.ownerOnly && !opts?.owner) throw new HttpError(403, 'Only the home device can do that') // closed when the caller names no principal
    const act = this.ctx.plugins.get(item.pluginId)?.inbox?.act
    if (!act) throw new HttpError(404, 'The app that posted this cannot act on it')
    await act(this.ctx, item, action)
    this.ctx.audit.log('inbox_action', item.agentId, { id, action: action.id, pluginId: item.pluginId })
    return true
  }
}
