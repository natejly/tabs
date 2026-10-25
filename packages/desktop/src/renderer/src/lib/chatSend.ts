import { PLAIN_ERROR } from './visibility'

/** Stop stays up for the whole turn. Send stays once the box has something to send. */
export function composerButtons(busy: boolean, hasContent: boolean): { stop: boolean; send: boolean } {
  return { stop: busy, send: !busy || hasContent }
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
  return PLAIN_ERROR
}
