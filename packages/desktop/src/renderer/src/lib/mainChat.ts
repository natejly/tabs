import { api } from '../api'
import { mainTarget, setThreads, threadsLoaded, threadsOf } from './threads'
import { openTab } from './workbench'

/** Open (or focus) a Bot's Main chat tab, not whatever thread was last open. Fetches the thread list first when it has not loaded. */
export async function openMain(botId: string, fallbackSession: string): Promise<void> {
  if (!threadsLoaded(botId)) { try { setThreads(botId, await api.threads(botId)) } catch { /* the fallback below */ } }
  const ref = mainTarget(threadsOf(botId), fallbackSession)
  if (ref) openTab({ kind: 'thread', ref, botId, title: threadsOf(botId).find((t) => t.id === ref)?.title ?? '' })
}
