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
/** The Bot's run ended and this page was part of it: Done, with no Unread mark (only the tab it last acted on gets that). */
export const markDone = (id: string): void => { if (!state.done[id]) put({ ...state, done: add(state.done, id) }) }
/** The page of tab `id` changed: Unread unless it is in front. */
export const markChanged = (id: string, front: string | null): void => { if (id !== front) put({ ...state, unread: add(state.unread, id) }) }
/** Keep tab, or the Bot drives again. */
export const clearDone = (id: string): void => put({ ...state, done: drop(state.done, id) })
/** The tab was opened (it is in front now). */
export const clearUnread = (id: string): void => put({ ...state, unread: drop(state.unread, id) })
export const forgetTab = (id: string): void => put({ done: drop(state.done, id), unread: drop(state.unread, id) })
/** Tabs with a Done or Unread mark that are not in `open`: nothing else would ever clear them. */
export const staleTabs = (s: S, open: ReadonlySet<string>): string[] => [...new Set([...Object.keys(s.done), ...Object.keys(s.unread)])].filter((id) => !open.has(id))
export const browserStatesNow = (): S => state
export const useBrowserStates = (): S => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), browserStatesNow)
export const resetBrowserStates = (): void => put({ done: {}, unread: {} })
/** A Bot's run just ended (working or thinking to idle). Waiting is not an end: the Bot is paused on you. */
export const ended = (prev: string | undefined, now: string | undefined): boolean => (prev === 'working' || prev === 'thinking') && now === 'idle'
export const busy = (s: string | undefined): boolean => s === 'working' || s === 'thinking'
/**
 * In a run that is on its page: working, or stopped to ask (`ran`: working until then) while the list of approvals does not show for what. The status changes before the list has loaded, and after the
 * owner's answer has left it. A wait the list has for the Bot is no part of this: `asksIn` finds it when it is in this chat, and in another chat (a routine's, another Bot's) it is not about this page.
 */
export const onPage = (status: string | undefined, ran: boolean, list: readonly Pick<PendingApproval, 'botId'>[], botId: string): boolean => busy(status) || (status === 'waiting' && ran && !list.some((p) => p.botId === botId))

/** Whether the Bot waits for an approval in this chat: its own chat, or a crew's, where the approval is the crew's and the Bot is a member. */
export const asksIn = (list: readonly Pick<PendingApproval, 'agentId' | 'botId'>[], chatId: string, botId: string): boolean => list.some((p) => p.agentId === botId || (p.agentId === chatId && p.botId === botId))

/** Whether an approval waits on this tab: the tab it names, else (it names none, or the page has no relay id) the tab the Bot last acted on. */
export const needsHere = (p: Pick<PendingApproval, 'tabKey'>, tab: string | undefined, acted: boolean): boolean => (p.tabKey && tab ? p.tabKey === tab : acted)
/** The oldest approval this Bot has waiting on this tab. */
export const pendingForTab = (list: readonly PendingApproval[], agentId: string, tab: string | undefined, acted: boolean): PendingApproval | undefined =>
  list.filter((p) => p.agentId === agentId && needsHere(p, tab, acted)).sort((a, b) => a.createdAt - b.createdAt)[0]

/** "wants to ..." from the approval's own words: the plain intent, else its title, lower-cased at the start (it follows "<Bot> wants to"). Null when all it says is a question ("Use the Bot's browser?"). */
export function wantsTo(p: Pick<PendingApproval, 'intent' | 'title' | 'summary'>, presTitle?: string): string | null {
  const t = [p.intent, presTitle, p.title].map((x) => (x ?? '').split('\n')[0]!.trim().replace(/[.]+$/, '')).find((x) => x && !x.endsWith('?'))?.slice(0, 140)
  if (!t) return null
  return t.includes(' ') && /^[A-Z][a-z]+$/.test(t.split(' ')[0]!) ? t[0]!.toLowerCase() + t.slice(1) : t // "Click X" follows "wants to"; a bare name keeps its capital
}

/** `[e1] button "Add to cart"` lines of a read_page result as ref -> label (page text: used as words only). */
export function refLabels(output: string | undefined): Record<string, string> {
  const m: Record<string, string> = {}
  for (const x of (output ?? '').matchAll(/\[(\w+)\] [\w-]+ "([^"\n]{1,80})"/g)) m[x[1]!] = x[2]!
  return m
}
/** The approval's own action row ("Click [e1]") in plain words with the element's name ("click Add to cart"), and its site. Null when it carries neither. */
export function actionOf(fields: readonly { label: string; value: string }[] | undefined, labels: Record<string, string> = {}): { action: string; site?: string } | null {
  const a = fields?.find((f) => /^action$/i.test(f.label))?.value
  if (!a) return null
  if ([...a.matchAll(/\[(\w+)\]/g)].some((m) => !labels[m[1]!])) return null // it names an element we cannot name
  const named = a.replace(/\s*\[(\w+)\]/g, (_m, r: string) => (labels[r] ? ` ${labels[r]}` : '')).replace(/\s+/g, ' ').trim()
  if (!named || /\[/.test(named)) return null
  const site = fields?.find((f) => /^site$/i.test(f.label))?.value
  return { action: /^[A-Z][a-z]+(?: |$)/.test(named) ? named[0]!.toLowerCase() + named.slice(1) : named, ...(site ? { site } : {}) }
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
