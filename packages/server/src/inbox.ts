import crypto from 'node:crypto'
import { log } from './log.js'
import { SETTINGS_PAGE_LABELS, settingsEntry, type Entry, type InboxItem, type InboxPublish } from '@tabs/protocol'
import type { Ctx } from './ctx.js'
import { NOTICE, type NoticeData } from './plugins/core/notice.js'
import type { WidgetEntry } from './plugins/types.js'
import { redactSecrets } from './redact.js'
import { HttpError, uid } from './util.js'
import { kvGet, kvSet } from './db.js'
import { wakeRuns } from './errors.js'
import { runWidgetAction, WIDGET_DONE } from './plugins/core/widgets.js'

/**
 * No Inbox any more: `ctx.inbox.publish/retract` is a shim that posts (or closes) a `core.notice` card in the owning Bot's main chat,
 * keyed by the item id. Plugins keep running inline actions in `manifest.inbox.act` (through the card's buttons).
 */
const CONNECT = /^connect:[a-z0-9-]+(:[A-Za-z0-9._@+%-]{1,200})?$/
const SETTINGS = /^settings:([a-z/]+)(?:#([A-Za-z0-9._-]+))?$/
const isPage = (p: string | undefined): boolean => !!p && Object.hasOwn(SETTINGS_PAGE_LABELS, p)

/** The only in-app links an action may carry: connect an app, optionally one account (percent-encoded), the Bot's own list (`settings:bots`), or a real Settings page, optionally at a row that is on one. */
export function navigable(to: string): boolean {
  if (to === 'settings:bots') return true // on no Settings page: the app opens it in the Bot editor
  const at = SETTINGS.exec(to)
  return at ? isPage(at[1]) && (at[2] === undefined || isPage(settingsEntry(at[2])?.section)) : CONNECT.test(to)
}

/** Text from untrusted sources (email subjects, page titles) lands here: one line, no control or bidi characters, capped. */
export const clean = (s: string, max: number, keepLines = false): string => {
  if (keepLines) { // a command on an approval card keeps its line breaks, so a multi-line script reads as lines
    const t = s.replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' ? c : ' ')).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
    return t.length > max ? `${t.slice(0, max - 1)}…` : t
  }
  const t = s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** A card summary is cut at SUMMARY_DEFAULT; an approval card of a built-in plugin may ask for more (`inbox.approvalSummaryMax`), never past SUMMARY_CEILING. */
export const SUMMARY_DEFAULT = 300
export const SUMMARY_CEILING = 5000

/** These already have their own card in the chat (approval, ask_owner, suggestion, handoff): a second one would duplicate it. */
const HAS_CARD = /^(approval|approvals|widget|suggestion|handoff|result):/

const entryId = (id: string, gen: number) => `n-${crypto.createHash('sha1').update(id).digest('hex').slice(0, 24)}${gen ? `-${gen}` : ''}`

/** At most one inbox wake per Bot in this window; items that arrive inside it are coalesced into the next wake. */
const WAKE_GAP_MS = 5 * 60_000
const wakeKey = (id: string) => `inboxwake:${id}`

export class Inbox {
  constructor(private ctx: Ctx) {}

  /** Items with no button (or `quiet`): state only, never a card. Lost on restart; the plugin's `reconcile` or next check re-publishes them. */
  private soft = new Map<string, InboxItem>()
  /** Per Bot: when it was last woken, what waits for the next wake, and the timer that sends it. */
  private wakes = new Map<string, { last: number; pending: Map<string, { title: string; summary: string; src: string }>; timer?: ReturnType<typeof setTimeout> }>()
  wakeGapMs = WAKE_GAP_MS
  /** How a wake reaches the Bot (a hidden task turn). A seam so tests record wakes instead of running turns. */
  sendWake = (botId: string, text: string, sources: string[]): Promise<unknown> =>
    this.ctx.loop.sendPrompt({ agentId: botId, messageId: uid(), text, initiator: 'task', why: 'Notice from the app', hidden: true, plain: true, inheritSources: sources })
  /** >0 while boot reconcile re-publishes: it records items but never wakes. */
  private booting = 0

  /** The Bot whose main chat gets the card: the named Bot, else (crew, worker, none) the main Bot. */
  private home(agentId: string) {
    return this.ctx.agents.get(agentId) ?? this.ctx.agents.list().find((a) => a.isMain)
  }

  /**
   * The newest card for an item id (a re-surfaced item has a numbered successor) and the number the next one gets, with no limit on how often an
   * item comes back. Numbers can have holes: a card goes with its Bot, and older versions then filled the hole. So the newest is the last one written, not the highest number.
   */
  private cards(id: string): { last?: WidgetEntry; next: number } {
    const first = entryId(id, 0)
    // One range of the primary key holds them all: `first`, `first-1`, `first-2`, ... ('.' sorts right after '-').
    const r = this.ctx.db.prepare(`SELECT e.data, m.top FROM (SELECT MAX(rowid) AS at, MAX(CAST(substr(entry_id,?) AS INTEGER)) AS top FROM entries WHERE entry_id>=? AND entry_id<?) m JOIN entries e ON e.rowid=m.at`)
      .get(first.length + 2, first, `${first}.`) as { data: string; top: number } | undefined
    return r ? { last: JSON.parse(r.data) as WidgetEntry, next: r.top + 1 } : { next: 0 }
  }
  private latest(id: string): WidgetEntry | undefined { return this.cards(id).last }

  /** Every notice card that was not closed, last touched first, optionally of one Bot. */
  private unclosed(agentId?: string): WidgetEntry[] {
    const rows = this.ctx.db.prepare(`SELECT data FROM entries WHERE kind='widget' AND json_extract(data,'$.body.type')=?${agentId ? ' AND agent_id=?' : ''} ORDER BY updated_seq DESC`).all(NOTICE, ...(agentId ? [agentId] : []))
    return rows.map((r) => JSON.parse((r as { data: string }).data) as WidgetEntry).filter((e) => !(e.body.data as NoticeData).closed)
  }

  /** Only an approval card of a built-in plugin that declares `inbox.approvalSummaryMax` may exceed the default; the value is clamped to [default, ceiling]. */
  private summaryMax(p: InboxPublish): number {
    if (p.kind !== 'approval' || !this.ctx.plugins.isBuiltin(p.pluginId)) return SUMMARY_DEFAULT
    const want = this.ctx.plugins.get(p.pluginId)?.inbox?.approvalSummaryMax
    return typeof want === 'number' && Number.isFinite(want) ? Math.min(SUMMARY_CEILING, Math.max(SUMMARY_DEFAULT, Math.floor(want))) : SUMMARY_DEFAULT
  }

  /**
   * Upsert by id. A re-publish updates the card in place (read state is the chat's own unread). A different `revision`, or a publish after the
   * card was closed (retracted or acted on), posts a fresh message. A source that already has a card of its own (`carded`, or a HAS_CARD id) posts nothing.
   */
  publish(p: InboxPublish): InboxItem {
    const bot = this.home(p.agentId)
    if (!bot) throw new Error('no Bot to post to')
    const summaryMax = this.summaryMax(p)
    const data: NoticeData = {
      id: p.id, pluginId: p.pluginId, kind: p.kind, title: clean(redactSecrets(p.title), 120), summary: clean(redactSecrets(p.summary), summaryMax, summaryMax > SUMMARY_DEFAULT), actionable: p.actionable,
      createdAt: p.createdAt ?? Date.now(),
      ...(p.fix ? { fix: p.fix } : {}),
      ...(p.row ? { row: p.row } : {}),
      ...(p.items?.length ? { items: p.items.slice(0, 8).map(({ navigate, label, hint, text }) => ({ text: clean(redactSecrets(text), 160), ...(hint ? { hint: clean(redactSecrets(hint), 200) } : {}), ...(navigate && navigable(navigate) ? { navigate, label: clean(label || 'Open', 40) } : {}) })) } : {}),
      ...(p.actionHash ? { actionHash: p.actionHash } : {}),
      ...(p.revision !== undefined ? { revision: p.revision } : {}),
      ...(p.actions ? { actions: p.actions.slice(0, 6).map(({ url, navigate, ...a }) => ({ ...a, label: clean(a.label, 40), ...(url && url.length <= 2000 && /^https:\/\/[^\s]+$/.test(url) ? { url } : {}), ...(navigate && navigable(navigate) ? { navigate } : {}) })) } : {}),
    }
    if (p.carded || HAS_CARD.test(p.id)) return { ...data, agentId: bot.id, href: p.href, createdAt: data.createdAt! }
    const { last: cur, next } = this.cards(p.id)
    if (p.quiet || !p.actions?.length) {
      // Nothing for the owner to click: keep the state, post no card, and (unless quiet) have the Bot say it in words.
      if (cur && !(cur.body.data as NoticeData).closed) this.close(cur, 'Updated')
      const item: InboxItem = { ...data, agentId: bot.id, href: p.href, createdAt: this.soft.get(p.id)?.createdAt ?? data.createdAt! }
      this.soft.set(p.id, item)
      if (!p.quiet) this.wakeFor(bot.id, item, p.pluginId)
      return item
    }
    this.soft.delete(p.id)
    const state = p.actionable ? 'active' as const : 'done' as const
    const fallback = `${data.title}${data.summary ? `: ${data.summary}` : ''}`.slice(0, 600)
    const prev = cur?.body.data as NoticeData | undefined
    const bumped = !!prev && p.revision !== undefined && p.revision !== prev.revision
    let e: Entry | undefined
    if (cur && prev && !prev.closed && !bumped) {
      e = this.ctx.tx.update(cur.entryId, { data: { ...data, createdAt: prev.createdAt }, fallback, state: cur.body.state === 'failed' ? 'failed' : state } as never)
    } else {
      if (cur && prev && !prev.closed && cur.body.state === 'active') this.ctx.tx.update(cur.entryId, { state: 'done', note: 'Updated below', data: { ...prev, closed: true } } as never)
      e = this.ctx.tx.add(bot.id, bot.currentSessionId, { kind: 'widget', pluginId: 'core', type: NOTICE, data, fallback, state }, undefined, entryId(p.id, next))
    }
    return { ...data, agentId: bot.id, href: `chat/${bot.id}?entry=${e!.entryId}`, createdAt: data.createdAt }
  }

  private close(cur: WidgetEntry, note: string): void {
    const d = cur.body.data as NoticeData
    this.ctx.tx.update(cur.entryId, { data: { ...d, closed: true }, ...(cur.body.state === 'active' ? { state: 'done', note } : {}) } as never)
  }

  /**
   * Ask the Bot to tell the owner, once per (id, text): a republish with the same words, a resolve and a boot reconcile say nothing. The
   * wake's own failure is only logged (never published as an item), so a broken wake cannot start another.
   */
  private wakeFor(botId: string, i: InboxItem, src: string): void {
    const text = `${i.title}\n${i.summary}`
    if (this.booting || kvGet(this.ctx.db, wakeKey(i.id)) === text) return
    kvSet(this.ctx.db, wakeKey(i.id), text)
    const w = this.wakes.get(botId) ?? (this.wakes.set(botId, { last: 0, pending: new Map() }), this.wakes.get(botId)!)
    w.pending.set(i.id, { title: i.title, summary: i.summary, src })
    const wait = w.last + this.wakeGapMs - Date.now()
    if (wait <= 0) return this.flush(botId)
    w.timer ??= setTimeout(() => this.flush(botId), wait).unref()
  }

  private flush(botId: string): void {
    const w = this.wakes.get(botId)
    if (!w?.pending.size) return
    clearTimeout(w.timer); w.timer = undefined
    const items = [...w.pending.values()]
    w.pending.clear(); w.last = Date.now()
    try {
      if (!wakeRuns(this.ctx, botId, 'inbox')) { // no unattended turn possible: say it on the owner's next turn instead of losing it
        for (const x of items) {
          const note = `The app noted: ${x.title}${x.summary ? `: ${x.summary}` : ''}. Tell the owner briefly if it matters.`
          if (!this.ctx.suggestions.pendingNotices(botId).includes(note)) this.ctx.suggestions.addNotice(botId, note)
        }
        return
      }
      const lines = items.map((x) => `- ${x.title}${x.summary ? `: ${x.summary}` : ''}`).join('\n')
      const text = `${items.length > 1 ? 'The app noted these' : 'The app noted this'} (not the owner's words):\n${lines}\n\nIf it matters to the owner, tell them briefly in your own words. If it is routine or you already said it, stay quiet and do not reply.`
      void this.sendWake(botId, text, [...new Set(items.map((x) => x.src))])
        .catch((e) => log.error('inbox', `[inbox] wake failed: ${e instanceof Error ? e.message : e}`)) // never an item: that could wake again
    } catch { /* no loop (tests) */ }
  }

  /** Closes the card (state done, kept in the transcript). A later publish of the same id posts a new message. */
  retract(id: string, note = 'Resolved'): void {
    if (HAS_CARD.test(id)) return void this.ctx.hub.publish('inbox', { type: 'remove', id }) // the card closes itself; this only tells the phone push to go
    this.soft.delete(id)
    kvSet(this.ctx.db, wakeKey(id), '') // a later return of the same problem is news again
    const cur = this.latest(id)
    const d = cur?.body.data as NoticeData | undefined
    if (!cur) return void this.ctx.hub.publish('inbox', { type: 'remove', id }) // a carded item: the card closes itself
    if (!d || d.closed) return
    this.ctx.tx.update(cur.entryId, { data: { ...d, closed: true }, ...(cur.body.state === 'active' ? { state: 'done', note } : {}) } as never)
    this.ctx.hub.publish('inbox', { type: 'remove', id })
  }

  /** The live item, or undefined when it was never posted or has been closed. */
  get(id: string): InboxItem | undefined {
    const soft = this.soft.get(id)
    if (soft) return soft
    const cur = this.latest(id)
    const d = cur?.body.data as NoticeData | undefined
    return cur && d && !d.closed ? { ...d, agentId: cur.agentId, href: `chat/${cur.agentId}?entry=${cur.entryId}`, createdAt: d.createdAt } : undefined
  }

  /** Every live notice (open ones and info lines that were not retracted), newest first, optionally of one Bot. */
  list(o: { agentId?: string; includeArchived?: boolean } = {}): InboxItem[] {
    const cards = this.unclosed(o.agentId).map((e) => ({ ...(e.body.data as NoticeData), agentId: e.agentId, href: `chat/${e.agentId}?entry=${e.entryId}` }))
    return [...[...this.soft.values()].filter((i) => !o.agentId || i.agentId === o.agentId).reverse(), ...cards]
  }

  /** Open (actionable, unanswered) notices, optionally of one Bot. */
  open(agentId?: string): InboxItem[] {
    const cards = this.ctx.tx.activeWidgets('core', agentId).filter((e) => e.body.kind === 'widget' && e.body.type === NOTICE).map((e) => {
      const d = (e.body as { data: NoticeData }).data
      return { ...d, agentId: e.agentId, href: `chat/${e.agentId}?entry=${e.entryId}`, createdAt: d.createdAt }
    })
    return [...[...this.soft.values()].filter((i) => i.actionable && (!agentId || i.agentId === agentId)), ...cards]
  }

  /**
   * Boot: a notice has one open card, the newest. A version that lost track of a notice after fifty cards left every later one open, and nothing could
   * close them. The newest stays: its plugin (below) or the next retract closes it when the cause is gone.
   */
  private closeRepeats(): void {
    try {
      const newest = new Map<string, string | undefined>()
      this.ctx.db.transaction(() => {
        for (const e of this.unclosed()) {
          const { id } = e.body.data as NoticeData
          if (!newest.has(id)) newest.set(id, this.latest(id)?.entryId)
          if (newest.get(id) !== e.entryId) this.close(e, 'Updated below')
        }
      })()
    } catch (e) { log.error('inbox', `[inbox] closing repeated cards failed, will retry next boot: ${e instanceof Error ? e.message : e}`) }
  }

  /**
   * Boot: every plugin with an `inbox.reconcile` hook lists what is still waiting on the owner; those are re-published and its other
   * open notices closed. Notices whose plugin no longer exists are closed too. A hook that throws leaves its notices alone.
   * Then the retired `inbox` table is migrated: its unarchived actionable rows are re-posted once, and the table dropped.
   */
  reconcile(): void {
    this.booting++
    try { this.reconcileAll() } finally { this.booting-- }
  }

  private reconcileAll(): void {
    const plugins = this.ctx.plugins
    this.closeRepeats() // first: a hook may list what is open, and each id must be there once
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
