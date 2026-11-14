import { api } from '../api'
import { routeTarget, setThreads, threadsLoaded, threadsOf } from './threads'
import { openTab, showMain } from './workbench'

/** A thread an item (approval, card, notification) asked for. Both the select() that carries it and the rail effect that follows read it, so it lives briefly rather than being consumed. */
const want = new Map<string, { sid: string; at: number }>()
const WANT_MS = 3000
export const wantThread = (botId: string, sid: string): void => void want.set(botId, { sid, at: Date.now() })
const wanted = (botId: string): string | undefined => { const w = want.get(botId); return w && Date.now() - w.at < WANT_MS ? w.sid : undefined }

/** Where a Bot click lands: the thread an item asked for (see wantThread) opens as a tab; otherwise the Bot's Main chat shows in the focused pane (or beside it), never as a tab and never whatever thread was last open. Fetches the thread list first when it has not loaded. */
export async function openMain(botId: string, fallbackSession: string, opts: { beside?: boolean } = {}): Promise<void> {
  if (!threadsLoaded(botId)) { try { setThreads(botId, await api.threads(botId)) } catch { /* the fallback below */ } }
  const ref = routeTarget(threadsOf(botId), wanted(botId), fallbackSession)
  const th = threadsOf(botId).find((t) => t.id === ref)
  if (th?.archived) { try { setThreads(botId, [await api.openThread(botId, ref), ...threadsOf(botId).filter((t) => t.id !== ref)]) } catch { /* it opens as it is */ } } // a card in a closed thread: bring the thread back
  if (th?.main || !th) return showMain(botId, opts) // no list entry: the Bot's open thread is its only chat, shown as the Main chat
  openTab({ kind: 'thread', ref, botId, title: th.title }, opts)
}

/** The thread an entry lives in (for chat links that name an entry); undefined when unknown. */
export const threadOfEntry = (botId: string, entryId: string): Promise<string | undefined> => api.threadOfEntry(botId, entryId).then((r) => r.sessionId ?? undefined).catch(() => undefined)

/** Bring an archived thread back (the existing switch path) before its tab opens; a live thread is left alone. */
export async function restoreThread(botId: string, id: string): Promise<void> {
  if (!threadsOf(botId).find((t) => t.id === id)?.archived) return
  setThreads(botId, [await api.openThread(botId, id), ...threadsOf(botId).filter((t) => t.id !== id)])
}
