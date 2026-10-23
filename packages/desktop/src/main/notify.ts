import type { Entry } from '@boathouse/protocol'
import { Notification, type BrowserWindow } from 'electron'
import { notificationFor } from './logic'
import { agentName } from './state'

const seen = new Set<string>()

/** Shows a native notification for the entry if it qualifies. Clicking opens that chat. */
export function notifyEntry(entry: Entry, getWindow: () => BrowserWindow | null, open: (view: string) => void): void {
  if (getWindow()?.isFocused()) return
  const n = notificationFor(entry, agentName(entry.agentId))
  if (!n || seen.has(n.key) || !Notification.isSupported()) return
  seen.add(n.key)
  if (seen.size > 500) seen.delete(seen.values().next().value as string)
  const note = new Notification({ title: n.title, body: n.body })
  note.on('click', () => open(`chat:${entry.agentId}`))
  note.show()
}
