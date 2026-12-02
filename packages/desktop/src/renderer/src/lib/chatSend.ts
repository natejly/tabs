import { OFFLINE_ERROR, PLAIN_ERROR } from './visibility'
import { api, errText } from '../api'
import { createReplayer, type OutboxEntry } from './outbox'
import { failPending, outbox, retryPending } from './pendingSends'
import { clearSend, markSend } from './sendState'
import { pageUpload } from './pageContext'
import { scoped, onWorkspaceChange } from './workspace'

/** Send always shows; stop button is gone. */
export function composerButtons(_busy: boolean, _hasContent: boolean): { stop: boolean; send: boolean } {
  return { stop: false, send: true }
}

const STOP_RE = /^(stop|cancel|halt|abort|quit|nevermind|never\s+mind|nvm|stop\s+(it|that|now|please)|please\s+stop|cancel\s+(it|that))$/i
/** True when the message is a clear stop/cancel/halt intent with no attachments implied. */
export function isStopIntent(text: string): boolean {
  return STOP_RE.test(text.trim().replace(/[.!\s]+$/, ''))
}

/** Retry sends the failed prompt again, once. The box is not part of this. */
export function retryPayload<T extends { messageId: string; queue?: boolean }>(failed: T): T {
  return { ...failed, queue: false }
}

/** Send failures and a chat that will not load. A stopped turn keeps its own sentence. */
export function surfaceError(raw: string, dev: boolean): string {
  if (dev || /^stopped\b/i.test(raw.trim())) return raw
  return raw === OFFLINE_ERROR ? raw : PLAIN_ERROR
}

let devNow = false
/** Composer keeps this current so replayed failures read the same as first-try ones. */
export const setOutboxDev = (d: boolean): void => { devNow = d }

/** The one send path: first try, Retry, and automatic replay after a reload or reconnect (same messageId, so the server dedupes). */
export const replayer = createReplayer({
  get box() { return outbox() },
  uploadPage: async (page, e) => {
    const up = pageUpload(page)
    return up ? api.uploadAttachment(e.agentId, new File([up.file.body], up.file.name, { type: 'text/plain' }), undefined, up.web) : undefined
  },
  send: (e: OutboxEntry, ids) => api.sendPrompt(e.agentId, e.text, e.images, ids, e.viewing as never, e.mentions, e.queue, e.replyTo, e.id, { now: e.now, parallel: e.parallel }),
  onStart: (e) => { retryPending(e.id, e.queue) },
  onSent: (e, mode) => { if (mode === 'started') clearSend(e.id); else markSend(e.id, mode) },
  onFail: (e, err) => { clearSend(e.id); failPending(e.id, surfaceError(errText(err), devNow)) },
})

let started = false
/** Replay unsent messages now and whenever the network or the window comes back; idempotent. The stream reconnect path can call `kickOutbox()` too. */
export const kickOutbox = (): void => { void replayer.kick(true) }
export function startOutboxReplay(): void {
  if (started || typeof window === 'undefined') return
  started = true
  replayer.setScope(scoped(''))
  onWorkspaceChange(() => { replayer.setScope(scoped('')); kickOutbox() })
  window.addEventListener('online', kickOutbox)
  window.addEventListener('focus', kickOutbox)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) kickOutbox() })
  setTimeout(kickOutbox, 1500) // after the connection is up
}
