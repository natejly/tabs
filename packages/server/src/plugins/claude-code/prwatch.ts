// PR watching ("babysit", T3 git-review-51) and the manual PR links of a session (git-review-50).
// A watched PR is read about every 2 minutes through `gh pr view` (no webhook). A change that matters wakes the session's Bots (and steers the session when it is running).
import type { CodeLinkedPr } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { redactSecrets } from '../../redact.js'
import { HttpError } from '../../util.js'
import { checksOf, gh, WATCH_FIELDS, type PrView } from './gh.js'
import { sendWake, wakeTargets } from './botwake.js'
import { liveRec, steer } from './runner.js'
import { save } from './save.js'
import { env as clock, sessions, type Rec } from './store.js'

export const POLL_MS = 120_000
const MAX_COMMENT_WAKES = 10, MAX_FAILED_READS = 8

export interface PrSnap { state: PrView['state']; head?: string; checks: PrView['checks']; conflict: boolean; comments: number; reviews: number; decision?: string }
export interface PrDiff { events: string[]; /** Why watching ends (merged, closed). */ stop?: string; commentOnly: boolean }

/** Pure: what changed between two reads that is worth waking for. Passed checks only counts after a pending read; a first read (no `a`) is a baseline and says nothing. */
export function diffSnap(a: PrSnap | undefined, b: PrSnap): PrDiff {
  if (!a) return { events: [], commentOnly: false, ...(b.state !== 'open' ? { stop: b.state } : {}) }
  const events: string[] = []
  if (b.state !== a.state && b.state !== 'open') return { events: [`the pull request was ${b.state}`], stop: b.state, commentOnly: false }
  if (b.checks === 'failed' && a.checks !== 'failed') events.push('a check failed')
  if (b.checks === 'passed' && a.checks === 'pending') events.push('the checks passed')
  if (b.conflict && !a.conflict) events.push('the branch now conflicts with its base')
  const hard = events.length
  if (b.comments > a.comments) events.push(`${b.comments - a.comments} new comment${b.comments - a.comments === 1 ? '' : 's'}`)
  if (b.reviews > a.reviews) events.push(`${b.reviews - a.reviews} new review${b.reviews - a.reviews === 1 ? '' : 's'}${b.decision ? ` (${b.decision.toLowerCase().replace(/_/g, ' ')})` : ''}`)
  return { events, commentOnly: events.length > 0 && hard === 0 }
}

/** `gh pr view` JSON -> snapshot. */
export function snapOf(j: { state?: string; headRefOid?: string; mergeable?: string; reviewDecision?: string; statusCheckRollup?: unknown; comments?: unknown; reviews?: unknown }): PrSnap {
  const st = String(j.state).toUpperCase()
  const n = (x: unknown) => (Array.isArray(x) ? x.length : 0)
  return { state: st === 'MERGED' ? 'merged' : st === 'CLOSED' ? 'closed' : 'open', ...(j.headRefOid ? { head: j.headRefOid } : {}), checks: checksOf(j.statusCheckRollup), conflict: String(j.mergeable).toUpperCase() === 'CONFLICTING', comments: n(j.comments), reviews: n(j.reviews), ...(j.reviewDecision ? { decision: j.reviewDecision } : {}) }
}

export async function readPr(ref: string, cwd?: string): Promise<{ snap: PrSnap; raw: Record<string, unknown> }> {
  const raw = JSON.parse(await gh(['pr', 'view', ref, '--json', WATCH_FIELDS], cwd)) as Record<string, unknown>
  return { snap: snapOf(raw), raw }
}

/** Pull requests of a session: the ones linked by hand, plus the one Tabs opened or found (listed first, never unlinked, it can be unwatched). */
export function prsOf(s: Rec): CodeLinkedPr[] {
  const own = s.result?.pr?.url
  const manual = s.linkedPrs ?? []
  return own && !manual.some((p) => p.url === own) ? [{ url: own }, ...manual] : manual
}

const URL_OK = (u: string): boolean => u.length <= 300 && /^https:\/\/[\w.-]+\/[\w./-]+\/(?:pull|pulls|merge_requests|pullrequests|pullrequest)\/\d+$/.test(u)
const isGithub = (u: string): boolean => /^https:\/\/github\.com\//.test(u)

const mine = (ctx: Ctx, id: string): Rec => { const s = liveRec(ctx, id) ?? sessions(ctx).get(id); if (!s) throw new HttpError(404, 'No such session'); return s }
function put(ctx: Ctx, s: Rec, prs: CodeLinkedPr[]): CodeLinkedPr[] {
  s.linkedPrs = prs
  if (!prs.length) delete s.linkedPrs
  save(ctx, s, true)
  return prsOf(s)
}

export function linkPr(ctx: Ctx, id: string, url: string): CodeLinkedPr[] {
  const s = mine(ctx, id)
  if (!URL_OK(url)) throw new HttpError(400, 'That is not a pull request or merge request address')
  if (prsOf(s).some((p) => p.url === url)) return prsOf(s)
  if ((s.linkedPrs?.length ?? 0) >= 20) throw new HttpError(409, 'A session can link at most 20 pull requests')
  return put(ctx, s, [...(s.linkedPrs ?? []), { url }])
}
export function unlinkPr(ctx: Ctx, id: string, url: string): CodeLinkedPr[] {
  const s = mine(ctx, id)
  if (url === s.result?.pr?.url) throw new HttpError(409, 'This is the pull request Tabs opened for the session; switch its watch off instead')
  return put(ctx, s, (s.linkedPrs ?? []).filter((p) => p.url !== url))
}
export function watchPr(ctx: Ctx, id: string, url: string, on: boolean): CodeLinkedPr[] {
  const s = mine(ctx, id)
  const have = prsOf(s).find((p) => p.url === url)
  if (!have) throw new HttpError(404, 'That pull request is not linked to this session')
  if (on && !isGithub(url)) throw new HttpError(409, 'Watching reads through gh, so it works for GitHub pull requests only')
  const rest = (s.linkedPrs ?? []).filter((p) => p.url !== url)
  watching(ctx).delete(`${id}|${url}`)
  return put(ctx, s, [...rest, { url, ...(on ? { watch: true } : {}) }])
}

interface W { snap?: PrSnap; at: number; commentWakes: number; fails: number }
const state = new CtxWeakMap<{ w: Map<string, W>; busy: boolean }>()
const watching = (ctx: Ctx): Map<string, W> => (state.get(ctx) ?? (state.set(ctx, { w: new Map(), busy: false }), state.get(ctx)!)).w
/** The comment the Bot just wrote is not news to it: raise the baseline. */
export const ownComment = (ctx: Ctx, id: string, url: string): void => { const w = watching(ctx).get(`${id}|${url}`); if (w?.snap) w.snap.comments++ }

function wake(ctx: Ctx, s: Rec, url: string, d: PrDiff, n: PrSnap): void {
  const text = [`[Pull request watch on "${s.title.replace(/\s+/g, ' ').slice(0, 120)}"]`, `session: ${s.id}`, `pr: ${url}`, `changed: ${d.events.join('; ')}`, `now: ${n.state}, checks ${n.checks}${n.conflict ? ', conflicts' : ''}`, '',
    d.stop ? 'Watching has ended. Tell the owner in one plain line.' : 'Read what changed with code_pr {action: "read"} (and ci_logs for a failed check). Fix it through the session with code {action: "message", session: "' + s.id + '"} when it is yours to fix; reply on the pull request only with code_pr comment.'].join('\n')
  const safe = redactSecrets(text)
  if (s.live) void steer(ctx, s.id, safe, 'next', undefined, undefined, { from: 'system' }).catch(() => {})
  sendWake(ctx, s, wakeTargets(ctx, s), safe, `Pull request ${url.split('/').slice(-2).join('/')}: ${d.events[0]}`)
}

/** From the 15 s tick: each watched PR at most once per POLL_MS, never overlapping. Ends on merge or close, a settled or discarded session, 10 comment-only wakes or 8 failed reads. */
export async function pollWatches(ctx: Ctx): Promise<void> {
  const st = state.get(ctx) ?? (state.set(ctx, { w: new Map(), busy: false }), state.get(ctx)!)
  if (st.busy) return
  st.busy = true
  try {
    for (const s of sessions(ctx).list()) {
      for (const p of prsOf(s)) {
        if (!p.watch) continue
        const key = `${s.id}|${p.url}`
        const w = st.w.get(key) ?? { at: -Infinity, commentWakes: 0, fails: 0 }
        st.w.set(key, w)
        if (s.discardedAt || s.phase === 'done') { void put(ctx, s, (s.linkedPrs ?? []).filter((x) => x.url !== p.url)); st.w.delete(key); continue } // the session settled
        const now = clock.now()
        if (now - w.at < POLL_MS) continue
        w.at = now
        let snap: PrSnap
        try { snap = (await readPr(p.url, s.cwd)).snap; w.fails = 0 } catch {
          if (++w.fails >= MAX_FAILED_READS) { void watchPr(ctx, s.id, p.url, false); }
          continue
        }
        const d = diffSnap(w.snap, snap)
        w.snap = snap
        if (d.commentOnly && ++w.commentWakes > MAX_COMMENT_WAKES) { void watchPr(ctx, s.id, p.url, false); continue }
        if (d.events.length) wake(ctx, s, p.url, d, snap)
        if (d.stop) void watchPr(ctx, s.id, p.url, false)
      }
    }
  } finally { st.busy = false }
}
