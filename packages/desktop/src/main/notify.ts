import { codeDelivery, type CodeNote, type Entry } from '@boathouse/protocol'
import { app, Notification, type BrowserWindow, type NotificationConstructorOptions } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { clickTarget, codeBanner, codeNoteTarget, dropKeys, groupNotes, handledKeys, notificationFor, parseSeen, remember, shouldNotify, type DeskNote } from './logic'
import { getDevMode } from './local-settings'
import { agentName, state } from './state'
import { guardNote, type NoteInfo } from './noteFailLogic'
import { notchFlash } from './notchPlugin'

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
  return guardNote(new Notification(opts), { flash: notchFlash, bounce: (k) => void app.dock?.bounce(k) }, { title: opts.title ?? 'Boathouse', body: opts.body ?? '', ...info }, onFail)
}

const pending: (DeskNote & { key: string })[] = []
let timer: NodeJS.Timeout | undefined
/** Shown notifications must stay referenced: on macOS a GC'd Notification loses its click handler. Keyed by approvalId or a counter; `keys` lets a handled item take its notification out of Notification Center. */
const shown = new Map<string, { n: Notification; keys: Set<string>; approval: boolean }>()
const bounces = new Map<string, number>()
let n = 0

const ok = (w: BrowserWindow | null, approval: boolean, agentId: string) =>
  shouldNotify({ enabled: state.notify, approval, agentId, focused: !!w?.isFocused(), visible: !!w && w.isVisible() && !w.isMinimized(), visibleChat: state.visibleChat })

function flush(getWindow: () => BrowserWindow | null, open: (view: string) => void): void {
  timer = undefined
  const batch = pending.splice(0)
  if (!batch.length || !Notification.isSupported()) return
  for (const g of groupNotes(batch)) {
    if (!ok(getWindow(), !!g.approvalId, g.agentId)) continue
    const id = g.approvalId ?? `n${n++}`
    const note = nativeNote({ title: g.title, body: g.body }, { approval: !!g.approvalId })
    const drop = () => { if (shown.get(id)?.n === note) shown.delete(id) } // only its own entry: a coding note may have replaced it under the same key
    note.on('click', () => { drop(); if (g.approvalId) stopBounce(g.approvalId); open(clickTarget(g)) })
    note.on('close', drop)
    shown.set(id, { n: note, keys: new Set(g.keys), approval: !!g.approvalId })
    if (shown.size > 50) shown.delete(shown.keys().next().value as string)
    note.show()
    if (g.approvalId && !getWindow()?.isFocused() && app.dock) bounces.set(g.approvalId, app.dock.bounce('critical'))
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
  pending.push({ ...note, agentId: entry.agentId, sessionId: entry.sessionId.split('~')[0], agentName: agentName(entry.agentId) })
  timer ??= setTimeout(() => flush(getWindow, open), note.approvalId ? 0 : 1200)
}

/** A coding session needs the owner, finished, failed or was merged. A system banner only when the owner is away (window unfocused, hidden or minimized): focused in the app they get the renderer's toast, and looking at that session's tab nothing. Clicking opens the session's tab. */
export function notifyCode(note: CodeNote, getWindow: () => BrowserWindow | null, open: (view: string) => void): void {
  const w = getWindow()
  const how = codeDelivery({ focused: !!w?.isFocused(), visible: !!w && w.isVisible() && !w.isMinimized(), viewing: state.viewingCode.includes(note.sessionId) })
  if (!codeBanner(state.notify, how) || !Notification.isSupported()) return
  const id = note.approvalId ?? `code:${note.sessionId}` // an approval's own banner (keyed by its id) is replaced by this one: one banner, and it opens the tab
  shown.get(id)?.n.close() // else one banner per session: a newer state replaces the older
  const n = nativeNote({ title: agentName(note.agentId), body: note.text }, { approval: !!note.approvalId })
  const drop = () => { if (shown.get(id)?.n === n) shown.delete(id) }
  n.on('click', () => { drop(); if (note.approvalId) stopBounce(note.approvalId); open(codeNoteTarget(note)) })
  n.on('close', drop)
  shown.set(id, { n, keys: new Set(), approval: !!note.approvalId }) // an answered approval closes it (resolveApproval)
  n.show()
}
