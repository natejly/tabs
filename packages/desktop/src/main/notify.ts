import { codeDelivery, type CodeNote, type Entry } from '@boathouse/protocol'
import { app, Notification, shell, type BrowserWindow, type NotificationConstructorOptions } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { t } from '../shared/i18n'
import { answerFromBanner } from './control'
import { bannerExtras, bounceKind, clickTarget, CODE_ASK_HOLD_MS, codeBanner, wireBannerActions, codeNoteTarget, dropKeys, dueNotes, groupNotes, handledKeys, isCodeApproval, notificationFor, parseSeen, quietAfterCode, remember, shouldNotify, type DeskNote } from './logic'
import { getDevMode } from './local-settings'
import { agentName, state } from './state'
import { guardNote, type NoteInfo } from './noteFailLogic'

const file = () => path.join(app.getPath('userData'), 'notified.json')
let seen: Set<string> | undefined
/** Persisted so a restart replaying old entries over SSE never re-notifies (or re-notifies something already handled). */
function seenSet(): Set<string> {
  if (!seen) { try { seen = new Set(parseSeen(fs.readFileSync(file(), 'utf8'))) } catch { seen = new Set() } }
  return seen
}
const saveSeen = () => { try { fs.writeFileSync(file(), JSON.stringify([...seenSet()])) } catch { /* best effort */ } }

/** Every native notification goes through here: unsigned macOS builds get `failed` instead of a banner, and the ping must still reach the owner. */
export function nativeNote(opts: NotificationConstructorOptions, info: Partial<NoteInfo> = {}, onFail?: () => void): Notification {
  return guardNote(new Notification(opts), { bounce: (k) => void app.dock?.bounce(k) }, { title: opts.title ?? 'Tabs', body: opts.body ?? '', ...info }, onFail)
}

const labels = () => ({ approve: t('Approve'), deny: t('Deny') })

const pending: (DeskNote & { key: string })[] = []
/** Approvals a coding note has spoken for (shown, or held back because the owner is on that tab): the card's own banner for the same ask stays quiet. */
const coded = new Set<string>()
/** When each Bot's last coding banner was shown. */
const codeBannerAt = new Map<string, number>()
let timer: NodeJS.Timeout | undefined
let timerAt = 0
/** One flush timer, always the earliest wanted: a note due sooner pulls it forward, one due later leaves it. */
function arm(ms: number, fn: () => void): void {
  const at = Date.now() + ms
  if (timer && timerAt <= at) return
  if (timer) clearTimeout(timer)
  timerAt = at
  timer = setTimeout(fn, ms)
}
/** Shown notifications must stay referenced: on macOS a GC'd Notification loses its click handler. Keyed by approvalId or a counter; `keys` lets a handled item take its notification out of Notification Center. */
const shown = new Map<string, { n: Notification; keys: Set<string>; approval: boolean }>()
const bounces = new Map<string, number>()
let n = 0

const ok = (w: BrowserWindow | null, approval: boolean, agentId: string) =>
  shouldNotify({ enabled: state.notify, approval, agentId, focused: !!w?.isFocused(), visible: !!w && w.isVisible() && !w.isMinimized(), visibleChat: state.visibleChat })

function flush(getWindow: () => BrowserWindow | null, open: (view: string) => void): void {
  timer = undefined
  const { ready: batch, later, nextIn } = dueNotes(pending, Date.now())
  pending.splice(0, pending.length, ...later)
  if (nextIn !== null) arm(nextIn, () => flush(getWindow, open))
  if (!batch.length || !Notification.isSupported()) return
  for (const g of groupNotes(batch)) {
    if (g.approvalId && coded.has(g.approvalId)) continue // its coding note already announced this ask
    if (!ok(getWindow(), !!g.approvalId, g.agentId)) continue
    const id = g.approvalId ?? `n${n++}`
    const note = nativeNote({ title: g.title, body: g.body, ...bannerExtras({ approval: !!g.approvalId, agentId: g.agentId }, labels()), ...(!g.approvalId && quietAfterCode(codeBannerAt.get(g.agentId), Date.now()) ? { silent: true } : {}) }, { approval: !!g.approvalId })
    const drop = () => { if (shown.get(id)?.n === note) shown.delete(id) } // only its own entry: a coding note may have replaced it under the same key
    note.on('click', () => { drop(); if (g.approvalId) stopBounce(g.approvalId); open(clickTarget(g)) })
    if (g.approvalId) wireBannerActions(note, g.approvalId, answerFromBanner, (act) => { if (act?.kind === 'resolve') resolveApproval(g.approvalId!); else if (act) open(clickTarget(g)) })
    note.on('close', drop)
    shown.set(id, { n: note, keys: new Set(g.keys), approval: !!g.approvalId })
    if (shown.size > 50) shown.delete(shown.keys().next().value as string)
    note.show()
    if (!getWindow()?.isFocused() && app.dock) { const b = app.dock.bounce(bounceKind(!!g.approvalId)); if (g.approvalId) bounces.set(g.approvalId, b) } // only an approval bounces until answered
  }
}

function stopBounce(approvalId: string): void {
  const id = bounces.get(approvalId)
  if (id !== undefined) app.dock?.cancelBounce(id)
  bounces.delete(approvalId)
}

/** The window got focus: the owner has seen it. Notifications stay (a pending approval is still waiting). */
export function clearBounces(): void { for (const k of [...bounces.keys()]) stopBounce(k) }

/** An approval was resolved (anywhere): drop its notification and dock bounce. */
export function resolveApproval(approvalId: string): void {
  stopBounce(approvalId)
  const g = shown.get(approvalId)
  shown.delete(approvalId)
  g?.n.close()
}

/** Retires notifications for `dead` keys: unsent ones leave the batch, shown ones close once nothing in them is left. */
function dismiss(dead: string[]): void {
  if (!dead.length) return
  for (let i = pending.length; i-- > 0;) if (dead.includes(pending[i]!.key)) pending.splice(i, 1)
  const groups = [...shown.entries()].map(([id, g]) => ({ id, ...g }))
  for (const g of dropKeys(groups, dead)) { shown.delete(g.id); g.n.close() }
}

/** Every entry update (not only fresh ones): an approval answered anywhere (approved, denied, expired, stopped) closes its notification. */
export const dismissHandled = (entry: Entry): void => dismiss(handledKeys(entry))


/** The owner is looking at the app: everything informational is stale. Pending approvals keep theirs. */
export function dismissAll(): void {
  for (let i = pending.length; i-- > 0;) if (!pending[i]!.approvalId) pending.splice(i, 1)
  for (const [id, g] of [...shown]) if (!g.approval) { shown.delete(id); g.n.close() }
}

/** Queues a native notification. Notes for one chat in the same short window are grouped (approvals never). Clicking opens the approval card, or the chat. */
export function notifyEntry(entry: Entry, getWindow: () => BrowserWindow | null, open: (view: string) => void): void {
  const note = notificationFor(entry, agentName(entry.agentId), getDevMode())
  if (!note || seenSet().has(note.key) || !Notification.isSupported() || !ok(getWindow(), !!note.approvalId, entry.agentId)) return
  remember(seenSet(), note.key)
  saveSeen()
  const hold = isCodeApproval(entry)
  pending.push({ ...note, agentId: entry.agentId, sessionId: entry.sessionId.split('~')[0], agentName: agentName(entry.agentId), ...(hold ? { due: Date.now() + CODE_ASK_HOLD_MS } : {}) })
  arm(hold ? CODE_ASK_HOLD_MS : note.approvalId ? 0 : 1200, () => flush(getWindow, open))
}

/** A coding session needs the owner, finished, failed or was merged. A system banner unless the owner is looking at that session's tab (window focused and shown): there is no in-app toast. Clicking opens the session's tab. */
export function notifyCode(note: CodeNote, getWindow: () => BrowserWindow | null, open: (view: string) => void): void {
  if (note.approvalId) { coded.add(note.approvalId); if (coded.size > 200) coded.delete(coded.values().next().value as string) } // spoken for, even when the owner is looking at that tab and hears nothing
  const w = getWindow()
  const how = codeDelivery({ focused: !!w?.isFocused(), visible: !!w && w.isVisible() && !w.isMinimized(), viewing: state.viewingCode.includes(note.sessionId), toast: note.toast })
  if (how === 'toast' && state.notify !== false) { w?.webContents.send('desktop:codeToast', { target: codeNoteTarget(note), text: note.text }); if (note.how !== 'banner') shell.beep(); return }
  if (!codeBanner(state.notify, how === 'toast' ? 'none' : how) || !Notification.isSupported()) return
  if (note.how === 'sound') { shell.beep(); return } // sound only: no banner
  codeBannerAt.set(note.agentId, Date.now())
  const id = note.approvalId ?? `code:${note.sessionId}` // an approval's own banner (keyed by its id) is replaced by this one: one banner, and it opens the tab
  shown.get(id)?.n.close() // else one banner per session: a newer state replaces the older
  const n = nativeNote({ title: agentName(note.agentId), body: note.text, ...bannerExtras({ approval: !!note.approvalId, agentId: note.agentId }, labels()), ...(note.how === 'banner' ? { silent: true } : {}) }, { approval: !!note.approvalId })
  const drop = () => { if (shown.get(id)?.n === n) shown.delete(id) }
  n.on('click', () => { drop(); if (note.approvalId) stopBounce(note.approvalId); open(codeNoteTarget(note)) })
  if (note.approvalId) wireBannerActions(n, note.approvalId, answerFromBanner, (act) => { if (act?.kind === 'resolve') resolveApproval(note.approvalId!); else if (act) open(codeNoteTarget(note)) })
  n.on('close', drop)
  shown.set(id, { n, keys: new Set(), approval: !!note.approvalId }) // an answered approval closes it (resolveApproval)
  n.show()
}
