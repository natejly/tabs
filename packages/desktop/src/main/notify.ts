import type { Entry } from '@boathouse/protocol'
import { app, Notification, type BrowserWindow } from 'electron'
import { clickTarget, groupNotes, notificationFor, shouldNotify, type DeskNote } from './logic'
import { getDevMode } from './local-settings'
import { agentName, state } from './state'

const seen = new Set<string>()
const pending: (DeskNote & { key: string })[] = []
let timer: NodeJS.Timeout | undefined
/** Shown notifications must stay referenced: on macOS a GC'd Notification loses its click handler. Keyed by approvalId or a counter. */
const shown = new Map<string, Notification>()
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
    const note = new Notification({ title: g.title, body: g.body })
    const drop = () => void shown.delete(id)
    note.on('click', () => { drop(); if (g.approvalId) stopBounce(g.approvalId); open(clickTarget(g)) })
    note.on('close', drop)
    shown.set(id, note)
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

/** The window got focus: the owner has seen it. */
export function clearBounces(): void { for (const k of [...bounces.keys()]) stopBounce(k) }

/** An approval was resolved (anywhere): drop its notification and dock bounce. */
export function resolveApproval(approvalId: string): void {
  stopBounce(approvalId)
  const note = shown.get(approvalId)
  shown.delete(approvalId)
  note?.close()
}

/** Queues a native notification. Notes for one chat in the same short window are grouped (approvals never). Clicking opens the approval card, or the chat. */
export function notifyEntry(entry: Entry, getWindow: () => BrowserWindow | null, open: (view: string) => void): void {
  const note = notificationFor(entry, agentName(entry.agentId), getDevMode())
  if (!note || seen.has(note.key) || !Notification.isSupported() || !ok(getWindow(), !!note.approvalId, entry.agentId)) return
  seen.add(note.key)
  if (seen.size > 500) seen.delete(seen.values().next().value as string)
  pending.push({ ...note, agentId: entry.agentId, agentName: agentName(entry.agentId) })
  timer ??= setTimeout(() => flush(getWindow, open), note.approvalId ? 0 : 1200)
}
