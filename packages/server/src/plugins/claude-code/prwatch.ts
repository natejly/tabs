// PR watching ("babysit", T3 git-review-51) and the manual PR links of a session (git-review-50).
// A watched PR is read about every 2 minutes through `gh pr view` (no webhook). A change that matters wakes the session's Bots (and steers the session when it is running).
import { backgroundPaused } from '../health/background.js'
import fs from 'node:fs'
import type { CodeLinkedPr } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { HttpError } from '../../util.js'
import { checksOf, gh, WATCH_FIELDS, type PrView } from './gh.js'
import { detectForge, forgeOf, parseRemote, remoteOf, type ForgeRead } from './forge/index.js'
import { loginFor } from './ghacct.js'
import { failedLine, failedNames, forget, newRemarks, recall, remember, wakeBody } from './prnews.js'
import { sendWake, wakeTargets } from './botwake.js'
import { liveRec, steer } from './runner.js'
import { save } from './save.js'
import { env as clock, repoOf, sessions, type Rec } from './store.js'

export const POLL_MS = 120_000
/** While checks run the PR is read more often (T3: running checks every 30 s on hosts without live updates). */
export const POLL_FAST_MS = 30_000
const MAX_COMMENT_WAKES = 10, MAX_FAILED_READS = 8

export interface PrSnap { state: PrView['state']; head?: string; checks: PrView['checks']; conflict: boolean; comments: number; reviews: number; decision?: string; /** Auto-merge or the merge queue holds it. */ queued?: boolean; /** Names of the failed checks, when the provider gives them. */ failed?: string[]; /** The commit whose passing checks were already told. */ toldPass?: string }
const PASSED = 'the checks passed'
export interface PrDiff { events: string[]; /** Why watching ends (merged, closed). */ stop?: string; commentOnly: boolean }

/** Pure: what changed between two reads that is worth waking for. Check news is per commit: a failure still standing is told once, and again only for a new commit, another check or a re-run. A first read (no `a`) is a baseline and says nothing. */
export function diffSnap(a: PrSnap | undefined, b: PrSnap): PrDiff {
  if (!a) return { events: [], commentOnly: false, ...(b.state !== 'open' ? { stop: b.state } : {}) }
  const events: string[] = []
  if (b.state !== a.state && b.state !== 'open') return { events: [`the pull request was ${b.state}`], stop: b.state, commentOnly: false }
  const moved = !!a.head && !!b.head && a.head !== b.head
  if (b.checks === 'failed') {
    const names = (b.failed ?? []).filter((n) => moved || a.checks !== 'failed' || !a.failed?.includes(n))
    if (a.checks !== 'failed' || moved || (a.failed && names.length)) events.push(failedLine(names))
  }
  if (b.checks === 'passed' && (moved || a.checks === 'pending' || a.checks === 'failed') && !(b.head && a.toldPass === b.head)) events.push(PASSED)
  if (b.conflict && !a.conflict) events.push('the branch now conflicts with its base')
  if (a.queued && !b.queued) events.push('it was dropped from the merge queue (auto-merge is off)')
  const hard = events.length
  if (b.comments > a.comments) events.push(`${b.comments - a.comments} new comment${b.comments - a.comments === 1 ? '' : 's'}`)
  if (b.reviews > a.reviews) events.push(`${b.reviews - a.reviews} new review${b.reviews - a.reviews === 1 ? '' : 's'}${b.decision ? ` (${b.decision.toLowerCase().replace(/_/g, ' ')})` : ''}`)
  return { events, commentOnly: events.length > 0 && hard === 0 }
}

/** `gh pr view` JSON -> snapshot. */
export function snapOf(j: { state?: string; headRefOid?: string; mergeable?: string; reviewDecision?: string; statusCheckRollup?: unknown; comments?: unknown; reviews?: unknown; autoMergeRequest?: unknown }): PrSnap {
  const st = String(j.state).toUpperCase()
  const n = (x: unknown) => (Array.isArray(x) ? x.length : 0)
  const failed = failedNames(j.statusCheckRollup)
  return { state: st === 'MERGED' ? 'merged' : st === 'CLOSED' ? 'closed' : 'open', ...(j.headRefOid ? { head: j.headRefOid } : {}), checks: checksOf(j.statusCheckRollup), conflict: String(j.mergeable).toUpperCase() === 'CONFLICTING', comments: n(j.comments), reviews: n(j.reviews), queued: !!j.autoMergeRequest, ...(failed.length ? { failed } : {}), ...(j.reviewDecision ? { decision: j.reviewDecision } : {}) }
}

export async function readPr(ref: string, cwd?: string, login?: string): Promise<{ snap: PrSnap; raw: Record<string, unknown> }> {
  const raw = JSON.parse(await gh(['pr', 'view', ref, '--json', WATCH_FIELDS], cwd, 15_000, login)) as Record<string, unknown>
  return { snap: snapOf(raw), raw }
}

/** Which provider a pull request address belongs to: the repo's own setting when it is on the repo's host, else the address's host. */
export async function forgeFor(ctx: Ctx, s: Rec | undefined, url: string): Promise<{ forge: ReturnType<typeof forgeOf>; cwd?: string; remote?: Awaited<ReturnType<typeof remoteOf>> }> {
  const cwd = s ? (fs.existsSync(s.cwd) ? s.cwd : repoOf(ctx, s.repoId)?.path) : undefined
  const remote = await remoteOf(cwd)
  const at = parseRemote(url)
  const kind = at && remote && at.host === remote.host ? repoOf(ctx, s?.repoId ?? '')?.forge ?? detectForge(at) : detectForge(at)
  return { forge: forgeOf(kind), ...(cwd ? { cwd } : {}), remote }
}

/** One read of a watched or linked pull request on whichever provider it is on: the snapshot, plus gh's raw JSON (GitHub) or the provider's read. */
export async function readAny(ctx: Ctx, s: Rec, url: string): Promise<{ snap: PrSnap; title?: string; number?: number; raw?: Record<string, unknown>; fr?: ForgeRead }> {
  const f = await forgeFor(ctx, s, url)
  if (f.forge.kind === 'github') { const { snap, raw } = await readPr(url, f.cwd, loginFor(ctx, s.repoId, url)); return { snap, raw, title: typeof raw.title === 'string' ? raw.title : undefined, number: typeof raw.number === 'number' ? raw.number : undefined } }
  if (!f.forge.read) throw new Error(`${f.forge.label} pull requests cannot be read from here`)
  const r = await f.forge.read(url, f.cwd, f.remote)
  if (!r.ok) throw new Error(r.why)
  const v = r.read
  return { snap: { state: v.view.state, ...(v.view.head ? { head: v.view.head } : {}), checks: v.view.checks, conflict: v.conflict, comments: v.comments, reviews: v.reviews, ...(v.decision ? { decision: v.decision } : {}) }, ...(v.title ? { title: v.title } : {}), number: v.view.number, fr: v }
}

/** Pull requests of a session: the ones linked by hand, plus the one Tabs opened or found (listed first, never unlinked, it can be unwatched). */
export function prsOf(s: Rec): CodeLinkedPr[] {
  const own = s.result?.pr?.url && !s.dismissedPrs?.includes(s.result.pr.url) ? s.result.pr.url : undefined
  const manual = s.linkedPrs ?? []
  const ownPr = s.result?.pr
  return own && ownPr && !manual.some((p) => p.url === own) ? [{ url: own, number: ownPr.number, state: ownPr.state, checks: ownPr.checks }, ...manual] : manual
}

const URL_OK = (u: string): boolean => u.length <= 300 && /^https:\/\/[\w.-]+\/[\w./-]+\/(?:pull|pulls|merge_requests|pullrequests|pullrequest)\/\d+$/.test(u)

const mine = (ctx: Ctx, id: string): Rec => { const s = liveRec(ctx, id) ?? sessions(ctx).get(id); if (!s) throw new HttpError(404, 'No such session'); return s }
function put(ctx: Ctx, s: Rec, prs: CodeLinkedPr[]): CodeLinkedPr[] {
  s.linkedPrs = prs
  if (!prs.length) delete s.linkedPrs
  save(ctx, s, true)
  return prsOf(s)
}
/** Keep what the last read said about a link (number, state, checks, title) for the header, Details and the session list. */
function note(ctx: Ctx, s: Rec, url: string, r: { snap: PrSnap; title?: string; number?: number }): void {
  const cur = (s.linkedPrs ?? []).find((p) => p.url === url)
  const next = { ...(cur ?? { url }), ...(r.number !== undefined ? { number: r.number } : {}), state: r.snap.state, checks: r.snap.checks, ...(r.title ? { title: r.title.slice(0, 200) } : {}) }
  if (cur && cur.state === next.state && cur.checks === next.checks && cur.title === next.title && cur.number === next.number) return
  put(ctx, s, cur ? (s.linkedPrs ?? []).map((p) => (p.url === url ? next : p)) : [...(s.linkedPrs ?? []), next])
}
/** After a link: read it once so the state shows without a watch. A failed read leaves the link bare. */
async function refreshLink(ctx: Ctx, s: Rec, url: string): Promise<void> {
  try { note(ctx, s, url, await readAny(ctx, s, url)) } catch { /* shown bare */ }
}

export function linkPr(ctx: Ctx, id: string, url: string): CodeLinkedPr[] {
  const s = mine(ctx, id)
  if (!URL_OK(url)) throw new HttpError(400, 'That is not a pull request or merge request address')
  s.dismissedPrs = s.dismissedPrs?.filter((u) => u !== url)
  if (!s.dismissedPrs?.length) delete s.dismissedPrs
  if (prsOf(s).some((p) => p.url === url)) return prsOf(s)
  if ((s.linkedPrs?.length ?? 0) >= 20) throw new HttpError(409, 'A session can link at most 20 pull requests')
  const out = put(ctx, s, [...(s.linkedPrs ?? []), { url }])
  void refreshLink(ctx, s, url)
  return out
}
/** The PR Tabs opened is dismissed (hidden, can be linked back); a manual link is removed. */
export function unlinkPr(ctx: Ctx, id: string, url: string): CodeLinkedPr[] {
  const s = mine(ctx, id)
  unwatch(ctx, `${id}|${url}`)
  if (url === s.result?.pr?.url) s.dismissedPrs = [...new Set([...(s.dismissedPrs ?? []), url])].slice(-20)
  return put(ctx, s, (s.linkedPrs ?? []).filter((p) => p.url !== url))
}
export function watchPr(ctx: Ctx, id: string, url: string, on: boolean): CodeLinkedPr[] {
  const s = mine(ctx, id)
  const have = prsOf(s).find((p) => p.url === url)
  if (!have) throw new HttpError(404, 'That pull request is not linked to this session')
  const at = parseRemote(url)
  if (on && !forgeOf(detectForge(at)).read && detectForge(at) !== 'github') throw new HttpError(409, `${forgeOf(detectForge(at)).label} has no command line tool Tabs can watch through`)
  const rest = (s.linkedPrs ?? []).filter((p) => p.url !== url)
  unwatch(ctx, `${id}|${url}`)
  const { watch: _w, ...keep } = have
  return put(ctx, s, [...rest, { ...keep, ...(on ? { watch: true } : {}) }])
}

interface W { snap?: PrSnap; at: number; commentWakes: number; fails: number }
const state = new CtxWeakMap<{ w: Map<string, W>; busy: boolean }>()
const watching = (ctx: Ctx): Map<string, W> => (state.get(ctx) ?? (state.set(ctx, { w: new Map(), busy: false }), state.get(ctx)!)).w
const unwatch = (ctx: Ctx, key: string): void => { watching(ctx).delete(key); forget(ctx, key) }
/** The comment the Bot just wrote is not news to it: raise the baseline. */
export const ownComment = (ctx: Ctx, id: string, url: string): void => { const key = `${id}|${url}`, w = watching(ctx).get(key); if (w?.snap) { w.snap.comments++; remember(ctx, key, w.snap, w.commentWakes) } }

function wake(ctx: Ctx, s: Rec, url: string, d: PrDiff, n: PrSnap, remarks: ReturnType<typeof newRemarks>): void {
  if (s.live) void steer(ctx, s.id, wakeBody(s, url, d, n, remarks, !!s.tainted), 'next', undefined, undefined, { from: 'system' }).catch(() => {})
  sendWake(ctx, s, wakeTargets(ctx, s), wakeBody(s, url, d, n, remarks, true), `Pull request ${url.split('/').slice(-2).join('/')}: ${d.events[0]}`)
}

/** From the 15 s tick: each watched PR at most once per POLL_MS (POLL_FAST_MS while its checks run), never overlapping. Ends on merge or close, a settled or discarded session, 10 comment-only wakes or 8 failed reads. */
export async function pollWatches(ctx: Ctx): Promise<void> {
  if (backgroundPaused(ctx)) return
  const st = state.get(ctx) ?? (state.set(ctx, { w: new Map(), busy: false }), state.get(ctx)!)
  if (st.busy) return
  st.busy = true
  try {
    for (const s of sessions(ctx).list()) {
      for (const p of prsOf(s)) {
        if (!p.watch) continue
        const key = `${s.id}|${p.url}`
        const w: W = st.w.get(key) ?? { at: -Infinity, commentWakes: 0, ...recall(ctx, key), fails: 0 }
        st.w.set(key, w)
        if (s.discardedAt || s.phase === 'done') { void put(ctx, s, (s.linkedPrs ?? []).filter((x) => x.url !== p.url)); unwatch(ctx, key); continue } // the session settled
        const now = clock.now()
        if (now - w.at < (w.snap?.checks === 'pending' ? POLL_FAST_MS : POLL_MS)) continue
        w.at = now
        let r: Awaited<ReturnType<typeof readAny>>
        try { r = await readAny(ctx, s, p.url); w.fails = 0 } catch {
          if (++w.fails >= MAX_FAILED_READS) { void watchPr(ctx, s.id, p.url, false); }
          continue
        }
        const snap = r.snap
        const d = diffSnap(w.snap, snap), remarks = newRemarks(r.raw, w.snap)
        const told = d.events.includes(PASSED) ? snap.head : snap.checks === 'failed' ? undefined : w.snap?.toldPass
        if (told) snap.toldPass = told
        w.snap = snap
        note(ctx, s, p.url, r)
        if (d.commentOnly) w.commentWakes++
        else if (d.events.length) w.commentWakes = 0 // real news in between: not two bots answering each other
        if (w.commentWakes > MAX_COMMENT_WAKES) { void watchPr(ctx, s.id, p.url, false); continue }
        if (d.events.length) wake(ctx, s, p.url, d, snap, remarks)
        remember(ctx, key, snap, w.commentWakes) // after the wake: a stop in between tells it twice, never not at all
        if (d.stop) void watchPr(ctx, s.id, p.url, false)
      }
    }
  } finally { st.busy = false }
}
