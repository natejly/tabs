import { classifyNotice, noticeKey, NEEDS_UNATTENDED_MODEL, type Entry, type NoticeEvent } from '@boathouse/protocol'
import { errorView } from './visibility'
import { tMsg } from './msgText'

/** What a chat's passing problems and failures become on screen: a toast, never a grey transcript row.
 *  - status (a fallback model, a retry, a restart): an info toast, the same words replacing one toast.
 *  - a failed turn: one line in the chat with Try again. An error toast (it stays until dismissed) only when that line is not on screen: another thread, or the chat behind a full page.
 *  Everything the owner must act on or read in context (approval cards, questions, Stopped by you, sign-in links) is not planned here and stays inline. */
export type ToastPlan =
  | { kind: 'status'; id: string; text: string }
  | { kind: 'error'; id: string; text: string; action?: 'retry' | 'settings' }

export interface PlanCtx {
  /** The chat is the one on screen. */
  viewed: boolean
  /** Its transcript is showing this entry, so a failure is already said there. */
  inChat: boolean
  /** When this app session began; older entries are history, not an arrival. */
  startedAt: number
  dev: boolean
  /** The owner's last message in that chat is known, so Try again can resend it. */
  canRetry: boolean
}

const FRESH_MS = 30_000

export function planEntryToast(e: Pick<Entry, 'entryId' | 'createdAt' | 'body'>, c: PlanCtx, now = Date.now()): ToastPlan | null {
  if (!c.viewed || e.createdAt < c.startedAt - 5_000 || now - e.createdAt > FRESH_MS) return null // history, a replay after reconnecting, or a chat the owner is not looking at
  const b = e.body
  if (b.kind === 'notice') return classifyNotice(b.text) === 'status' ? { kind: 'status', id: noticeKey(b.text), text: b.msg ? tMsg(b.msg) : b.text } : null
  if (b.kind === 'error') {
    if (c.inChat) return null
    const v = errorView(b, c.dev)
    const action = b.code === NEEDS_UNATTENDED_MODEL ? 'settings' : v.retry && c.canRetry ? 'retry' : undefined
    return { kind: 'error', id: `err-${e.entryId}`, text: v.text, ...(action ? { action } : {}) }
  }
  return null
}

/** A `notice` channel frame: always status, shown only for the chat on screen. */
export function planNoticeEvent(n: NoticeEvent, viewed: boolean): ToastPlan | null {
  return viewed && n.text.trim() ? { kind: 'status', id: n.key, text: n.msg ? tMsg(n.msg) : n.text } : null
}

/** The connection toast: one live toast while the stream is down, dismissed on resolve, and "Reconnected" once (never when it was never reported down). */
export type ConnectionStep = 'down' | 'up' | 'none'
export function connectionStep(prevDown: boolean, offline: boolean): ConnectionStep {
  if (offline && !prevDown) return 'down'
  if (!offline && prevDown) return 'up'
  return 'none'
}
