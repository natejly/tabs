import type { Entry } from '@boathouse/protocol'
import { app, Notification, type BrowserWindow } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { dropKeys, groupNotes, handledKeys, inboxKeys, notificationFor, parseSeen, remember, type DeskNote } from './logic'
import { agentName, state } from './state'

const file = () => path.join(app.getPath('userData'), 'notified.json')
let seen: Set<string> | undefined
/** Persisted so a restart replaying old entries over SSE never re-notifies (or re-notifies something already handled). */
function seenSet(): Set<string> {
  if (!seen) { try { seen = new Set(parseSeen(fs.readFileSync(file(), 'utf8'))) } catch { seen = new Set() } }
  return seen
}
const saveSeen = () => { try { fs.writeFileSync(file(), JSON.stringify([...seenSet()])) } catch { /* best effort */ } }

const pending: (DeskNote & { key: string })[] = []
/** Shown notifications, so a handled item can be taken out of Notification Center. */
const live: { n: Notification; keys: Set<string> }[] = []
let timer: NodeJS.Timeout | undefined

function flush(getWindow: () => BrowserWindow | null, open: (view: string) => void): void {
  timer = undefined
  const batch = pending.splice(0)
  if (!batch.length || !state.notify || getWindow()?.isFocused() || !Notification.isSupported()) return
  for (const g of groupNotes(batch)) {
    const note = new Notification({ title: g.title, body: g.body })
    const rec = { n: note, keys: new Set(g.keys) }
    note.on('click', () => open(`chat:${g.agentId}`))
    note.on('close', () => { const i = live.indexOf(rec); if (i >= 0) live.splice(i, 1) })
    live.push(rec)
    note.show()
  }
}

/** Retires notifications for `dead` keys: unsent ones leave the batch, shown ones close once nothing in them is left. */
function dismiss(dead: string[]): void {
  if (!dead.length) return
  for (let i = pending.length; i-- > 0;) if (dead.includes(pending[i]!.key)) pending.splice(i, 1)
  for (const g of dropKeys(live, dead)) g.n.close()
}

/** Every entry update (not only fresh ones): an approval answered anywhere closes its notification. */
export const dismissHandled = (entry: Entry): void => dismiss(handledKeys(entry))

/** An inbox item was read, archived or removed (any device). */
export const dismissInbox = (id: string): void => dismiss(inboxKeys(id, [...live.flatMap((g) => [...g.keys]), ...pending.map((p) => p.key)]))

/** The owner is looking at the app, so everything shown is stale. */
export function dismissAll(): void {
  pending.length = 0
  for (const g of live.splice(0)) g.n.close()
}

/** Queues a native notification. Notes for one chat in the same short window are grouped. Clicking opens that chat. */
export function notifyEntry(entry: Entry, getWindow: () => BrowserWindow | null, open: (view: string) => void): void {
  if (!state.notify || getWindow()?.isFocused()) return
  const n = notificationFor(entry, agentName(entry.agentId))
  if (!n || seenSet().has(n.key) || !Notification.isSupported()) return
  remember(seenSet(), n.key)
  saveSeen()
  pending.push({ ...n, agentId: entry.agentId, agentName: agentName(entry.agentId) })
  timer ??= setTimeout(() => flush(getWindow, open), 1200)
}
