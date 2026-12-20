import type { Msg } from './display.js'

/** Which grey "notice" rows are live status (a toast, never a transcript row) and which are conversation history (they stay inline).
 *  Status = a passing condition the owner only needs to know about once: a fallback model, a retry, a restart, an offline computer, an auto-save.
 *  History = anything that explains the transcript in place or needs an action: Stopped by you, Start fresh, a sign-in link, a plan that did not change.
 *  Servers announce status on the `notice` channel (never a row); the patterns below hide the rows older servers already stored. */
export interface NoticeEvent {
  agentId: string
  sessionId: string
  /** Same key = same toast, replaced in place (a repeat never stacks). */
  key: string
  text: string
  /** The same notice as a translatable message: clients show it in their language and fall back to `text`. */
  msg?: Msg
}

const STATUS = [
  /was unavailable, so this reply used /, // model fallback
  /^The model stopped answering\. Trying once more\.?$/,
  /^The app restarted while the Bot was working\. That turn was interrupted; the Bot is picking it up again\.?$/, // the held variant waits for the owner and stays
  /^An image was too large and was removed from this conversation\.?$/,
  /is offline\. Running on .+ instead\.?$/,
  /had \d+ pages open and closed the oldest/,
  /^Auto-saved to the Library as /,
  /is no longer connected, so .+ is using its own model\./,
]

export type NoticeClass = 'status' | 'history'
export const classifyNotice = (text: string): NoticeClass => (STATUS.some((r) => r.test(text.trim())) ? 'status' : 'history')

/** A stable toast key for a notice's wording (same words = same toast). */
export function noticeKey(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0
  return `notice-${h.toString(36)}`
}
