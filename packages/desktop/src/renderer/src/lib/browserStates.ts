import { useSyncExternalStore } from 'react'
import type { EntryBody, PendingApproval } from '@boathouse/protocol'
import { composeEdits, fromReview, type ComposerState } from './composer'

/**
 * What a Bot tab can show beyond "driving": Done (the run ended on this tab), Unread (it finished or changed while another tab was in front),
 * Needs you (an approval is waiting). Pure transitions plus a tiny store; components/BrowserStateDriver.tsx feeds it.
 */
interface S { done: Readonly<Record<string, true>>; unread: Readonly<Record<string, true>> }
let state: S = { done: {}, unread: {} }
const subs = new Set<() => void>()
const put = (s: S) => { state = s; subs.forEach((f) => f()) }
const add = (m: Readonly<Record<string, true>>, id: string) => (m[id] ? m : { ...m, [id]: true as const })
const drop = (m: Readonly<Record<string, true>>, id: string) => { if (!m[id]) return m; const { [id]: _x, ...rest } = m; return rest }

/** The Bot's run ended on tab `id`: Done, and Unread unless that tab is the one in front. */
export const markFinished = (id: string, front: string | null): void => put({ done: add(state.done, id), unread: id === front ? state.unread : add(state.unread, id) })
/** The page of tab `id` changed: Unread unless it is in front. */
export const markChanged = (id: string, front: string | null): void => { if (id !== front) put({ ...state, unread: add(state.unread, id) }) }
/** Keep tab, or the Bot drives again. */
export const clearDone = (id: string): void => put({ ...state, done: drop(state.done, id) })
/** The tab was opened (it is in front now). */
export const clearUnread = (id: string): void => put({ ...state, unread: drop(state.unread, id) })
export const forgetTab = (id: string): void => put({ done: drop(state.done, id), unread: drop(state.unread, id) })
export const browserStatesNow = (): S => state
export const useBrowserStates = (): S => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), browserStatesNow)
export const resetBrowserStates = (): void => put({ done: {}, unread: {} })
/** A Bot's run just ended (working or thinking to idle). Waiting is not an end: the Bot is paused on you. */
export const ended = (prev: string | undefined, now: string | undefined): boolean => (prev === 'working' || prev === 'thinking') && now === 'idle'
export const busy = (s: string | undefined): boolean => s === 'working' || s === 'thinking'

/** The oldest approval the Bot has waiting. */
export const pendingFor = (list: readonly PendingApproval[], agentId: string): PendingApproval | undefined =>
  list.filter((p) => p.agentId === agentId).sort((a, b) => a.createdAt - b.createdAt)[0]

/** "wants to ..." line: the plain intent, else the title, lower-cased at the start (it follows "<Bot> wants to"). */
export function wantsTo(p: Pick<PendingApproval, 'intent' | 'title' | 'summary'>, presTitle?: string): string {
  const t = (presTitle || p.intent || p.title || p.summary || 'continue').split('\n')[0]!.trim().replace(/[.]+$/, '').slice(0, 140)
  return t.includes(' ') && /^[A-Z][a-z]+$/.test(t.split(' ')[0]!) ? t[0]!.toLowerCase() + t.slice(1) : t // "Click X" follows "wants to"; a bare name keeps its capital
}

export interface Draft { to: string[]; subject: string; body: string; init: ComposerState }
/** A message the Bot drafted, when the approval already carries its text (the Gmail send/draft preview). Nothing is invented for other approvals. */
export function draftOf(body: Pick<Extract<EntryBody, { kind: 'approval' }>, 'review'> | undefined): Draft | null {
  const r = body?.review
  if (!r || r.type !== 'google.compose') return null
  const init = fromReview(r.data as Record<string, unknown>)
  return init.body.trim() ? { to: init.to, subject: init.subject, body: init.body, init } : null
}
/** What Send resolves with after the owner edited the body ({} = send as drafted). */
export const draftEdits = (d: Draft, body: string): Record<string, unknown> => composeEdits(d.init, { ...d.init, body })
