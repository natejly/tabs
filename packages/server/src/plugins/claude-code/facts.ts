import fs from 'node:fs'
import type { CodeResult, CodeShip } from '@boathouse/protocol'
import { redactSecrets } from '../../redact.js'
import { claimedPr, forgeOf, prInRepo, viewPr } from './forge/index.js'
import { untrackedLines } from './details.js'
import { git } from './git.js'

export const MESSAGE_CAP = 100_000
/** Redacted, and cut with an explicit marker (never silently). */
export const capMessage = (m: string): string => { const r = redactSecrets(m); return r.length > MESSAGE_CAP ? `${r.slice(0, MESSAGE_CAP)}\n\n[cut at ${MESSAGE_CAP} characters]` : r }

export { claimedPr } // the last PR/MR URL the worker wrote on the task's forge: its claim, which the server then checks (forge/)

export interface FactsIn { cwd: string; branch?: string; ship?: CodeShip; prev?: CodeResult; message?: string; now: number; /** Old records: the repo's configured base when no base was recorded. */ fallbackBase?: string; /** Boot migration: no network (gh) calls, just git and the claimed URL. */ noPr?: boolean }

const T = 10_000
const ok = async <X>(f: () => Promise<X>): Promise<X | undefined> => { try { return await f() } catch { return undefined } }

/** Server-measured facts for a task, from git and gh. Never throws; what cannot be read is left out and shows as "could not be read". The worker's message is kept apart as its claim. */
/** `git diff --numstat -z -M`: `add\tdel\tpath\0`, or `add\tdel\t\0old\0new\0` for a rename. */
export function numstat(z: string): { path: string; add: number; del: number }[] {
  const t = z.split('\0'), out: { path: string; add: number; del: number }[] = []
  for (let i = 0; i < t.length; i++) {
    const m = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(t[i]!)
    if (!m) continue
    const n = (x: string) => (x === '-' ? 0 : Number(x) || 0)
    if (m[3] === '') { out.push({ path: t[i + 2] ?? '', add: n(m[1]!), del: n(m[2]!) }); i += 2 } else out.push({ path: m[3]!, add: n(m[1]!), del: n(m[2]!) })
  }
  return out
}
/** `git diff --name-status -z -M`: path -> A, M, D, R (T counts as M). */
export function nameStatus(z: string): Map<string, string> {
  const t = z.split('\0'), out = new Map<string, string>()
  for (let i = 0; i < t.length; i++) {
    const c = /^([A-Z])\d*$/.exec(t[i]!)?.[1]
    if (!c) continue
    if (c === 'R' || c === 'C') { out.set(t[i + 2] ?? '', c === 'C' ? 'A' : 'R'); i += 2 } else { out.set(t[i + 1] ?? '', c === 'T' ? 'M' : c); i += 1 }
  }
  return out
}
export async function gather(i: FactsIn): Promise<CodeResult> {
  const { cwd, branch, ship, now } = i
  const base: CodeResult = {
    ...i.prev, at: now, ...(i.message !== undefined ? { message: capMessage(i.message) } : {}),
    ...(branch ? { branch } : {}), ...(ship?.base ? { base: ship.base } : {}), ...(ship?.baseSha ? { baseSha: ship.baseSha } : {}), ...(ship?.baseStale ? { baseStale: true } : {}), ...(ship ? { ship: { mode: ship.mode, ...(ship.why ? { why: ship.why } : {}) } } : {}),
  }
  if (!fs.existsSync(cwd)) return { ...base, worktreeGone: true }
  delete base.worktreeGone
  const from = ship?.baseSha ?? ship?.base ?? i.fallbackBase
  const r: CodeResult = base
  for (const k of ['commitsAhead', 'filesChanged', 'insertions', 'deletions', 'files', 'dirty', 'pushed', 'reviewOn', ...(i.noPr ? [] : ['claimedPrUrl', 'pr', 'prNote'] as const)] as const) delete r[k] // stale from an earlier turn; with noPr the last PR check stands
  r.dirty = await ok(async () => !!(await git(cwd, ['status', '--porcelain'], { timeout: T })).trim())
  if (r.dirty === undefined) delete r.dirty
  if (from) {
    const n = await ok(async () => Number((await git(cwd, ['rev-list', '--count', `${from}..HEAD`, '--'], { timeout: T })).trim()))
    if (n !== undefined && Number.isFinite(n)) r.commitsAhead = n
    // The session's whole change, as the Diff tab reads it: merge-base to the working tree (committed or not) plus new untracked files. Counting only `from...HEAD` said "0 files" while the Diff showed the uncommitted ones.
    const mb = (await ok(() => git(cwd, ['merge-base', from, 'HEAD', '--'], { timeout: T })))?.trim() || from
    const ns = await ok(() => git(cwd, ['diff', '--numstat', '-z', '-M', mb, '--'], { timeout: T }))
    const st = ns === undefined ? undefined : await ok(() => git(cwd, ['diff', '--name-status', '-z', '-M', mb, '--'], { timeout: T }))
    if (ns !== undefined) {
      const kind = nameStatus(st ?? '')
      const files: { path: string; add: number; del: number; status: string }[] = numstat(ns).map((f) => ({ ...f, status: kind.get(f.path) ?? 'M' }))
      const fresh = (await ok(() => git(cwd, ['ls-files', '--others', '--exclude-standard', '-z'], { timeout: T })))?.split('\0').filter(Boolean) ?? []
      for (const n of fresh.slice(0, 100)) { const [add] = untrackedLines(cwd, [n]); if (add) files.push({ path: n, add, del: 0, status: 'A' }) } // like the Diff tab: an empty new file counts nothing
      r.filesChanged = files.length
      r.insertions = files.reduce((x, f) => x + f.add, 0)
      r.deletions = files.reduce((x, f) => x + f.del, 0)
      r.files = files.slice(0, 30)
    }
  }
  if (branch) {
    const has = await ok(() => git(cwd, ['rev-parse', '-q', '--verify', `refs/remotes/origin/${branch}`], { timeout: T }))
    r.pushed = has === undefined ? false : await ok(() => git(cwd, ['merge-base', '--is-ancestor', 'HEAD', `refs/remotes/origin/${branch}`, '--'], { timeout: T }).then(() => true, () => false)) ?? false
  }
  if (i.noPr) { const c = claimedPr(i.message ?? i.prev?.message, ship?.forge); if (c) r.claimedPrUrl = c } else await verifyPr(r, cwd, i)
  r.reviewOn = r.pr ? 'pr' : r.pushed ? 'branch' : 'local'
  return r
}

/** Checks the PR with the task forge's CLI (gh for GitHub): the claimed URL if the worker gave one, else the task branch. */
async function verifyPr(r: CodeResult, cwd: string, i: FactsIn): Promise<void> {
  const claim = claimedPr(i.message ?? i.prev?.message, i.ship?.forge)
  if (claim) r.claimedPrUrl = claim
  const b = i.branch
  const changed = !!r.commitsAhead || !!r.dirty
  const at = new Date(i.now).toISOString().slice(11, 16) + ' UTC'
  if (i.ship?.mode !== 'pr' && !claim) {
    if (changed && b) r.prNote = `${i.ship?.why ?? 'No pull request was set up'}: the work is on branch ${b}${r.pushed ? ' and pushed' : ' only'}.`
    return
  }
  if (!claim && !(r.pushed && b)) {
    if (changed && b) r.prNote = r.commitsAhead ? `Nothing was pushed and no pull request was opened: the work is on branch ${b} only.` : `Uncommitted changes remain on branch ${b}; nothing was committed, pushed or opened as a pull request.`
    return
  }
  const got = await viewPr(claim ?? b!, cwd, i.ship?.forge)
  if (got.ok) {
    if (b && got.pr.head && got.pr.head !== b) { r.prNote = `The pull request ${got.pr.url} is for branch ${got.pr.head}, not this task's branch ${b}.`; return }
    if (!(await prInRepo(got.pr.url, cwd))) { r.prNote = `The pull request ${got.pr.url} is in another repository than this task's origin, so it is not counted as this task's.`; return }
    r.pr = { url: got.pr.url, number: got.pr.number, state: got.pr.state, draft: got.pr.draft, checks: got.pr.checks, verifiedAt: i.now }
    return
  }
  if (got.missing) r.prNote = claim ? `The worker says it opened ${claim} but no such pull request exists (checked with ${forgeOf(i.ship?.forge).cli} at ${at}).` : `Branch ${b} is pushed but no pull request was opened for it (checked with ${forgeOf(i.ship?.forge).cli} at ${at}).`
  else r.prNote = `${claim ? `The worker says it opened ${claim}, but` : 'Tabs'} could not check for a pull request (${got.why}).`
}

const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`
/** "changed 3 files, added 1" (zero kinds left out); "no files changed" when none. A plain folder's counterpart of git's numbers. */
export function plainSummary(p: NonNullable<CodeResult['plain']>): string {
  const parts = ([[p.changed, 'changed'], [p.added, 'added'], [p.deleted, 'deleted']] as const).filter(([n]) => n > 0).map(([n, v], i) => `${v} ${i ? n : plural(n, 'file')}`)
  return `${parts.length ? parts.join(', ') : 'no files changed'}${p.capped ? ' (large folder: counted the first 20,000 files)' : ''}`
}
/** The one measured line. */
export function measuredLine(r: CodeResult | undefined): string {
  if (!r) return 'Measured: nothing could be read (the task has no recorded result).'
  if (r.worktreeGone) return 'Measured: the working folder is gone, so nothing could be read from git.'
  if (r.plain) return `Measured: ${plainSummary(r.plain)} (not a git folder).`
  const p: string[] = []
  if (r.commitsAhead !== undefined) p.push(`${plural(r.commitsAhead, 'commit')} ahead of ${r.base ?? 'its base'}`)
  if (r.filesChanged !== undefined) p.push(`${plural(r.filesChanged, 'file')} changed (+${r.insertions ?? 0} −${r.deletions ?? 0})`)
  if (r.pushed !== undefined) p.push(r.pushed ? 'pushed' : 'not pushed')
  if (r.dirty !== undefined) p.push(r.dirty ? 'uncommitted changes remain' : 'working tree clean')
  if (r.baseStale) p.push(`couldn't check ${r.base ?? 'the base branch'} for updates`)
  return p.length ? `Measured: ${p.join(', ')}` : 'Measured: git could not be read.'
}

/** The measured facts for the owner's eyes, in plain words ("Nothing committed yet, 1 file changed (+1 −0), changes not committed"). measuredLine keeps its "Measured:" label for the model; push state is the caller's to say. */
export function plainFacts(r: CodeResult | undefined): string {
  if (!r) return 'Nothing could be read from the task.'
  if (r.worktreeGone) return 'The working folder is gone, so nothing could be read.'
  if (r.plain) { const t = plainSummary(r.plain); return `${t[0]!.toUpperCase()}${t.slice(1)}.` }
  const p: string[] = []
  if (r.commitsAhead !== undefined) p.push(r.commitsAhead ? plural(r.commitsAhead, 'commit') : 'nothing committed yet')
  if (r.filesChanged !== undefined) p.push(`${plural(r.filesChanged, 'file')} changed (+${r.insertions ?? 0} −${r.deletions ?? 0})`)
  if (r.dirty !== undefined) p.push(r.dirty ? 'changes not saved' : 'everything committed')
  if (r.baseStale) p.push(`couldn't check ${r.base ?? 'the base branch'} for updates`)
  const t = p.join(', ')
  return t ? `${t[0]!.toUpperCase()}${t.slice(1)}.` : 'Git could not be read.'
}

/** "PR: <url> · open · checks passed", or the note that says why there is none. */
export function prLine(r: CodeResult | undefined): string | undefined {
  if (r?.pr) return `PR: ${r.pr.url} · ${r.pr.state}${r.pr.draft ? ' (draft)' : ''} · ${r.pr.checks === 'none' ? 'no checks' : r.pr.checks === 'unknown' ? 'checks not read' : `checks ${r.pr.checks}`}`
  return r?.prNote
}
