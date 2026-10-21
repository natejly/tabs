import type { InboxAction, InboxItem, InboxPublish } from '@grokbot/protocol'
import type { Ctx } from './ctx.js'
import { Coll } from './db.js'
import { HttpError } from './util.js'

/**
 * "Everything waiting on the owner". Core only owns the collection, the hook and the SSE channel:
 * plugins publish/retract their own items (`ctx.inbox.publish/retract`) and run inline actions in `manifest.inbox.act`.
 */
export class Inbox {
  private coll: Coll<InboxItem>
  constructor(private ctx: Ctx) {
    this.coll = new Coll<InboxItem>(ctx.db, 'inbox')
  }

  /** Upsert by id. A re-publish keeps read/archived/createdAt. */
  publish(p: InboxPublish): InboxItem {
    const prev = this.coll.get(p.id)
    const crewId = p.crewId ?? (this.ctx.agents.get(p.agentId) as { crewId?: string } | undefined)?.crewId
    const item: InboxItem = {
      ...p,
      ...(crewId ? { crewId } : {}),
      createdAt: prev?.createdAt ?? p.createdAt ?? Date.now(),
      read: prev?.read ?? false,
      archived: prev?.archived ?? false,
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
    if (!this.coll.get(id)) throw new HttpError(404, 'No such inbox item')
    this.retract(id)
  }

  /** Run one inline action through the owning plugin's normal path. */
  async act(id: string, actionId: string): Promise<void> {
    const item = this.coll.get(id)
    if (!item) throw new HttpError(404, 'No such inbox item')
    if (!item.actionable) throw new HttpError(409, 'Nothing to do here any more')
    const action: InboxAction | undefined = item.actions?.find((a) => a.id === actionId)
    if (!action) throw new HttpError(400, 'Not an action of this item')
    const act = this.ctx.plugins.get(item.pluginId)?.inbox?.act
    if (!act) throw new HttpError(404, 'The app that posted this cannot act on it')
    await act(this.ctx, item, action)
    this.ctx.audit.log('inbox_action', item.agentId, { id, action: action.id, pluginId: item.pluginId })
  }
}
