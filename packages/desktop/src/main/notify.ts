import type { Entry } from '@boathouse/protocol'
import { Notification, type BrowserWindow } from 'electron'
import { groupNotes, notificationFor, type DeskNote } from './logic'
import { getDevMode } from './local-settings'
import { agentName, state } from './state'

const seen = new Set<string>()
const pending: (DeskNote & { key: string })[] = []
let timer: NodeJS.Timeout | undefined

function flush(getWindow: () => BrowserWindow | null, open: (view: string) => void): void {
  timer = undefined
  const batch = pending.splice(0)
  if (!batch.length || !state.notify || getWindow()?.isFocused() || !Notification.isSupported()) return
  for (const g of groupNotes(batch)) {
    const note = new Notification({ title: g.title, body: g.body })
    note.on('click', () => open(`chat:${g.agentId}`))
    note.show()
  }
}

/** Queues a native notification. Notes for one chat in the same short window are grouped. Clicking opens that chat. */
export function notifyEntry(entry: Entry, getWindow: () => BrowserWindow | null, open: (view: string) => void): void {
  if (!state.notify || getWindow()?.isFocused()) return
  const n = notificationFor(entry, agentName(entry.agentId), getDevMode())
  if (!n || seen.has(n.key) || !Notification.isSupported()) return
  seen.add(n.key)
  if (seen.size > 500) seen.delete(seen.values().next().value as string)
  pending.push({ ...n, agentId: entry.agentId, agentName: agentName(entry.agentId) })
  timer ??= setTimeout(() => flush(getWindow, open), 1200)
}
