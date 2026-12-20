// Issues linked to coding sessions (T3 git-review-64): the link lives on the session record; the issue reads back the sessions that track it.
import type { CodeLinkedIssue } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { liveRec } from './runner.js'
import { save } from './save.js'
import { sessions, type Rec } from './store.js'

export const MAX_ISSUE_LINKS = 20
const mine = (ctx: Ctx, id: string): Rec => { const s = liveRec(ctx, id) ?? sessions(ctx).get(id); if (!s) throw new HttpError(404, 'No such session'); return s }
export const issuesOf = (s: Pick<Rec, 'linkedIssues'>): CodeLinkedIssue[] => s.linkedIssues ?? []
const same = (a: { url: string }, b: { url: string }): boolean => a.url.toLowerCase() === b.url.toLowerCase()

export function linkIssue(ctx: Ctx, id: string, issue: CodeLinkedIssue): CodeLinkedIssue[] {
  const s = mine(ctx, id)
  const list = issuesOf(s)
  const have = list.find((x) => same(x, issue))
  if (have) { // linking again refreshes the title and state
    s.linkedIssues = list.map((x) => (x === have ? { ...x, ...issue } : x))
  } else {
    if (list.length >= MAX_ISSUE_LINKS) throw new HttpError(409, `A session can link at most ${MAX_ISSUE_LINKS} issues`)
    s.linkedIssues = [...list, { ...issue, ...(issue.title ? { title: issue.title.slice(0, 200) } : {}) }]
  }
  save(ctx, s, true)
  return issuesOf(s)
}
export function unlinkIssue(ctx: Ctx, id: string, url: string): CodeLinkedIssue[] {
  const s = mine(ctx, id)
  s.linkedIssues = issuesOf(s).filter((x) => !same(x, { url }))
  if (!s.linkedIssues.length) delete s.linkedIssues
  save(ctx, s, true)
  return issuesOf(s)
}
/** Sessions (not discarded) that track this issue, newest first, for the issue's "Linked sessions". */
export function sessionsLinking(ctx: Ctx, url: string): { id: string; title: string; state: string; agentId: string }[] {
  return sessions(ctx).list().filter((s) => !s.discardedAt && issuesOf(s).some((x) => same(x, { url }))).sort((a, b) => b.createdAt - a.createdAt).map((s) => ({ id: s.id, title: s.title, state: s.state, agentId: s.agentId }))
}
