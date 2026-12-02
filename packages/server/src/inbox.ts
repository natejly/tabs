import crypto from 'node:crypto'
import { log } from './log.js'
import type { Entry, InboxItem, InboxPublish } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { NOTICE, type NoticeData } from './plugins/core/notice.js'
import type { WidgetEntry } from './plugins/types.js'
import { redactSecrets } from './redact.js'
import { HttpError } from './util.js'
import { runWidgetAction, WIDGET_DONE } from './plugins/core/widgets.js'

/**
 * No Inbox any more: `ctx.inbox.publish/retract` is a shim that posts (or closes) a `core.notice` card in the owning Bot's main chat,
 * keyed by the item id. Plugins keep running inline actions in `manifest.inbox.act` (through the card's buttons).
 */
/** The only in-app links an action may carry: connect an app, optionally one account (percent-encoded). */
export const NAVIGATE = /^(connect:[a-z0-9-]+(:[A-Za-z0-9._@+%-]{1,200})?|settings:(models|general|connections|bots))$/

/** Text from untrusted sources (email subjects, page titles) lands here: one line, no control or bidi characters, capped. */
export const clean = (s: string, max: number): string => {
  const t = s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** These already have their own card in the chat (approval, ask_owner, suggestion, handoff): a second one would duplicate it. */
const HAS_CARD = /^(approval|approvals|widget|suggestion|handoff|result):/

const entryId = (id: string, gen: number) => `n-${crypto.createHash('sha1').update(id).digest('hex').slice(0, 24)}${gen ? `-${gen}` : ''}`

export class Inbox {
  constructor(private ctx: Ctx) {}

  /** The Bot whose main chat gets the card: the named Bot, else (crew, worker, none) the main Bot. */
  private home(agentId: string) {
    return this.ctx.agents.get(agentId) ?? this.ctx.agents.list().find((a) => a.isMain)
  }

  /** The newest card for an item id (a re-surfaced item has a numbered successor). */
  private latest(id: string): WidgetEntry | undefined {
    let last: WidgetEntry | undefined
    for (let g = 0; g < 50; g++) {
      const e = this.ctx.tx.get(entryId(id, g))
      if (!e) break
      last = e as WidgetEntry
    }
    return last
  }
  private gen(id: string): number {
    let g = 0
    while (this.ctx.tx.get(entryId(id, g))) g++
    return g
  }

  /**
   * Upsert by id. A re-publish updates the card in place (read state is the chat's own unread). A different `revision`, or a publish after the
   * card was closed (retracted or acted on), posts a fresh message. A source that already has a card of its own (`carded`, or a HAS_CARD id) posts nothing.
   */
  publish(p: InboxPublish): InboxItem {
    const bot = this.home(p.agentId)
    if (!bot) throw new Error('no Bot to post to')
    const data: NoticeData = {
      id: p.id, pluginId: p.pluginId, kind: p.kind, title: clean(redactSecrets(p.title), 120), summary: clean(redactSecrets(p.summary), 300), actionable: p.actionable,
      createdAt: p.createdAt ?? Date.now(),
      ...(p.fix ? { fix: p.fix } : {}),
      ...(p.row ? { row: p.row } : {}),
      ...(p.items?.length ? { items: p.items.slice(0, 8).map(({ navigate, label, hint, text }) => ({ text: clean(redactSecrets(text), 160), ...(hint ? { hint: clean(redactSecrets(hint), 200) } : {}), ...(navigate && NAVIGATE.test(navigate) ? { navigate, label: clean(label || 'Open', 40) } : {}) })) } : {}),
      ...(p.actionHash ? { actionHash: p.actionHash } : {}),
      ...(p.revision !== undefined ? { revision: p.revision } : {}),
      ...(p.actions ? { actions: p.actions.slice(0, 6).map(({ url, navigate, ...a }) => ({ ...a, label: clean(a.label, 40), ...(url && url.length <= 2000 && /^https:\/\/[^\s]+$/.test(url) ? { url } : {}), ...(navigate && NAVIGATE.test(navigate) ? { navigate } : {}) })) } : {}),
    }
    if (p.carded || HAS_CARD.test(p.id)) return { ...data, agentId: bot.id, href: p.href, createdAt: data.createdAt! }
    const state = p.actionable ? 'active' as const : 'done' as const
    const fallback = `${data.title}${data.summary ? `: ${data.summary}` : ''}`.slice(0, 600)
    const cur = this.latest(p.id)
    const prev = cur?.body.data as NoticeData | undefined
    const bumped = !!prev && p.revision !== undefined && p.revision !== prev.revision
    let e: Entry | undefined
    if (cur && prev && !prev.closed && !bumped) {
      e = this.ctx.tx.update(cur.entryId, { data: { ...data, createdAt: prev.createdAt }, fallback, state: cur.body.state === 'failed' ? 'failed' : state } as never)
    } else {
      if (cur && prev && !prev.closed && cur.body.state === 'active') this.ctx.tx.update(cur.entryId, { state: 'done', note: 'Updated below', data: { ...prev, closed: true } } as never)
      e = this.ctx.tx.add(bot.id, bot.currentSessionId, { kind: 'widget', pluginId: 'core', type: NOTICE, data, fallback, state }, undefined, entryId(p.id, cur ? this.gen(p.id) : 0))
    }
    return { ...data, agentId: bot.id, href: `chat/${bot.id}?entry=${e!.entryId}`, createdAt: data.createdAt }
  }

  /** Closes the card (state done, kept in the transcript). A later publish of the same id posts a new message. */
  retract(id: string, note = 'Resolved'): void {
    if (HAS_CARD.test(id)) return void this.ctx.hub.publish('inbox', { type: 'remove', id }) // the card closes itself; this only tells the phone push to go
    const cur = this.latest(id)
    const d = cur?.body.data as NoticeData | undefined
    if (!cur) return void this.ctx.hub.publish('inbox', { type: 'remove', id }) // a carded item: the card closes itself
    if (!d || d.closed) return
    this.ctx.tx.update(cur.entryId, { data: { ...d, closed: true }, ...(cur.body.state === 'active' ? { state: 'done', note } : {}) } as never)
    this.ctx.hub.publish('inbox', { type: 'remove', id })
  }

  /** The live item, or undefined when it was never posted or has been closed. */
  get(id: string): InboxItem | undefined {
    const cur = this.latest(id)
    const d = cur?.body.data as NoticeData | undefined
    return cur && d && !d.closed ? { ...d, agentId: cur.agentId, href: `chat/${cur.agentId}?entry=${cur.entryId}`, createdAt: d.createdAt } : undefined
  }

  /** Every live notice (open ones and info lines that were not retracted), newest first, optionally of one Bot. */
  list(o: { agentId?: string; includeArchived?: boolean } = {}): InboxItem[] {
    const rows = this.ctx.db.prepare(`SELECT data FROM entries WHERE kind='widget' AND json_extract(data,'$.body.type')=?${o.agentId ? ' AND agent_id=?' : ''} ORDER BY updated_seq DESC`).all(NOTICE, ...(o.agentId ? [o.agentId] : []))
    return rows.map((r) => JSON.parse((r as { data: string }).data) as WidgetEntry).filter((e) => !(e.body.data as NoticeData).closed)
      .map((e) => ({ ...(e.body.data as NoticeData), agentId: e.agentId, href: `chat/${e.agentId}?entry=${e.entryId}` }))
  }

  /** Open (actionable, unanswered) notices, optionally of one Bot. */
  open(agentId?: string): InboxItem[] {
    return this.ctx.tx.activeWidgets('core', agentId).filter((e) => e.body.kind === 'widget' && e.body.type === NOTICE).map((e) => {
      const d = (e.body as { data: NoticeData }).data
      return { ...d, agentId: e.agentId, href: `chat/${e.agentId}?entry=${e.entryId}`, createdAt: d.createdAt }
    })
  }

  /**
   * Boot: every plugin with an `inbox.reconcile` hook lists what is still waiting on the owner; those are re-published and its other
   * open notices closed. Notices whose plugin no longer exists are closed too. A hook that throws leaves its notices alone.
   * Then the retired `inbox` table is migrated: its unarchived actionable rows are re-posted once, and the table dropped.
   */
  reconcile(): void {
    const plugins = this.ctx.plugins
    for (const m of plugins.list()) {
      if (!m.inbox?.reconcile) continue
      try {
        const want = m.inbox.reconcile(this.ctx)
        const keep = new Set(want.map((w) => w.id))
        for (const w of want) this.publish({ ...w, pluginId: m.id })
        for (const i of this.open()) if (i.pluginId === m.id && !keep.has(i.id)) this.retract(i.id)
      } catch (e) { log.error('inbox', `[inbox] ${m.id} reconcile failed: ${e instanceof Error ? e.message : e}`) }
    }
    for (const i of this.open()) if (!plugins.get(i.pluginId)) this.retract(i.id)
    this.migrateLegacy()
  }

  /** Runs a button of the live notice (what a tap on its card does). Idempotent: a notice that is already gone or closed is a no-op and returns false. */
  async act(id: string, actionId: string, opts?: { owner?: boolean }): Promise<boolean> {
    const cur = this.latest(id)
    if (!cur || cur.body.state !== 'active') return false
    const owner = !!(cur.body.data as NoticeData).actions?.find((a) => a.id === actionId)?.ownerOnly
    try { await runWidgetAction(this.ctx, cur.entryId, owner ? 'act-owner' : 'act', { action: actionId }, { kind: opts?.owner ? 'owner' : 'device' } as never) } catch (e) {
      if (e instanceof HttpError && e.status === 409 && e.message === WIDGET_DONE) return false
      throw e
    }
    return true
  }

  private migrateLegacy(): void {
    const db = this.ctx.db
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='inbox'").get()) return
      const rows = db.prepare('SELECT data FROM inbox ORDER BY rowid').all().map((r) => JSON.parse((r as { data: string }).data) as InboxPublish & { archived?: boolean; read?: boolean })
      for (const { archived, read: _r, ...p } of rows) if (p.actionable && !archived && !this.latest(p.id)) this.publish(p) // old read and archived rows are dropped
      db.exec('DROP TABLE inbox')
    } catch (e) { log.error('inbox', `[inbox] legacy migration failed, will retry next boot: ${e instanceof Error ? e.message : e}`) }
  }
}
