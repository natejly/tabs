import { OFFLINE_ERROR, PLAIN_ERROR } from './visibility'

/** Send always shows; stop button is gone. */
export function composerButtons(_busy: boolean, _hasContent: boolean): { stop: boolean; send: boolean } {
  return { stop: false, send: true }
}

const STOP_RE = /^(stop|cancel|halt|abort|quit|nevermind|never\s+mind|nvm|stop\s+(it|that|now|please)|please\s+stop|cancel\s+(it|that))$/i
/** True when the message is a clear stop/cancel/halt intent with no attachments implied. */
export function isStopIntent(text: string): boolean {
  return STOP_RE.test(text.trim().replace(/[.!\s]+$/, ''))
}

/** The trailing button: live voice while the box is empty (no text, no attachments), Send as soon as there is something. */
export function trailingButton(hasContent: boolean): 'voice' | 'send' {
  return hasContent ? 'send' : 'voice'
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
