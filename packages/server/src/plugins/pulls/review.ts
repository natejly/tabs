// PR code review (T3 git-review-42, 43): the diff of a pull request that is not a Tabs session, its review threads, and submitting a review.
import type { CodeDiffFile } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { Q, run, THREADS_Q } from './ghrun.js'

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- gh JSON, read defensively below
const s = (x: unknown, n = 8000): string => (typeof x === 'string' ? x.slice(0, n) : '')
const arr = (x: unknown): J[] => (Array.isArray(x) ? x : [])
const PATCH_MAX = 400_000

/** `gh pr diff` output to the per-file shape CodeDiff shows (a patch holds the file's whole `diff --git` block). */
export function splitDiff(text: string): CodeDiffFile[] {
  const files: CodeDiffFile[] = []
  for (const block of text.split(/^(?=diff --git )/m)) {
    const head = /^diff --git a\/(.+?) b\/(.+)$/m.exec(block)
    if (!head) continue
    const status = /^new file mode/m.test(block) ? 'A' : /^deleted file mode/m.test(block) ? 'D' : 'M'
    const binary = /^(Binary files .* differ|GIT binary patch)/m.test(block)
    const cut = block.length > PATCH_MAX
    files.push({ path: status === 'D' ? head[1]! : head[2]!, status, ...(binary ? { binary: true } : { patch: cut ? block.slice(0, PATCH_MAX) : block }), ...(cut ? { cut: true } : {}) })
  }
  return files
}

export interface ThreadComment { id: string; who: string; body: string; at: string; url: string; canEdit: boolean }
export interface Thread { id: string; path: string; line: number; startLine: number; /** LEFT = the old file's line. */ side: 'LEFT' | 'RIGHT'; resolved: boolean; outdated: boolean; canResolve: boolean; comments: ThreadComment[] }
export interface Review { sha: string; prId: string; threads: Thread[] }

export function threadsOf(j: J): Review {
  const pr = j.data?.repository?.pullRequest ?? {}
  return {
    sha: s(pr.headRefOid, 64), prId: s(pr.id, 120),
    threads: arr(pr.reviewThreads?.nodes).map((t) => ({
      id: s(t.id, 120), path: s(t.path, 500), line: Number(t.line ?? t.originalLine) || 0, startLine: Number(t.startLine ?? t.line ?? t.originalLine) || 0, side: t.diffSide === 'LEFT' ? 'LEFT' as const : 'RIGHT' as const,
      resolved: !!t.isResolved, outdated: !!t.isOutdated, canResolve: !!(t.viewerCanResolve || t.viewerCanUnresolve),
      comments: arr(t.comments?.nodes).map((c) => ({ id: s(c.id, 120), who: s(c.author?.login, 80), body: s(c.body), at: s(c.createdAt, 40), url: s(c.url, 400), canEdit: !!c.viewerCanUpdate })),
    })).filter((t) => t.id && t.path),
  }
}

const repoParts = (url: string): { owner: string; name: string; number: string } => { const [owner, name, , number] = url.split('/').slice(3); return { owner: owner!, name: name!, number: number! } }
const WITHHELD = 'GitHub withheld this file because the diff is very large. Open it on GitHub.'
/** The files of a pull request, or of one of its commits. A diff GitHub refuses as too large falls back to its file list (300 files at most; a file without a patch is withheld). */
export async function diffOf(ctx: Ctx, url: string, commit?: string): Promise<CodeDiffFile[]> {
  const { owner, name, number } = repoParts(url)
  if (commit) return splitDiff(await run(ctx, ['api', '-H', 'Accept: application/vnd.github.diff', `repos/${owner}/${name}/commits/${commit}`], false, 60_000))
  try { return splitDiff(await run(ctx, ['pr', 'diff', url], false, 60_000)) } catch (e) {
    const out: CodeDiffFile[] = []
    for (let page = 1; page <= 3; page++) {
      let got: J[]
      try { got = arr(JSON.parse(await run(ctx, ['api', `repos/${owner}/${name}/pulls/${number}/files?per_page=100&page=${page}`], false, 60_000))) } catch { throw e }
      for (const f of got) {
        const path = s(f.filename, 500), st = f.status === 'added' ? 'A' as const : f.status === 'removed' ? 'D' as const : 'M' as const
        out.push(typeof f.patch === 'string' ? { path, status: st, patch: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${f.patch.slice(0, PATCH_MAX)}`, ...(f.patch.length > PATCH_MAX ? { cut: true } : {}) } : { path, status: st, error: WITHHELD })
      }
      if (got.length < 100) break
    }
    return out
  }
}
export async function reviewOf(ctx: Ctx, url: string): Promise<Review> {
  const { owner, name, number } = repoParts(url)
  return threadsOf(JSON.parse(await run(ctx, ['api', 'graphql', '-f', `query=${THREADS_Q}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${number}`])))
}
export async function headOf(ctx: Ctx, url: string): Promise<string> {
  return s((JSON.parse(await run(ctx, ['pr', 'view', url, '--json', 'headRefOid'])) as J).headRefOid, 64)
}

export type ThreadAct = { kind: 'resolve' | 'unresolve'; id: string } | { kind: 'reply' | 'edit'; id: string; body: string }
export async function threadAct(ctx: Ctx, a: ThreadAct): Promise<void> {
  const q = { resolve: Q.resolve, unresolve: Q.unresolve, reply: Q.reply, edit: Q.editReview }[a.kind]
  await run(ctx, ['api', 'graphql', '-f', `query=${q}`, '-f', `id=${a.id}`, ...('body' in a ? ['-f', `body=${a.body}`] : [])], true)
}

export interface DraftComment { path: string; line: number; startLine?: number; side: 'LEFT' | 'RIGHT'; body: string }
export type Verdict = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT'
const lit = (x: string): string => JSON.stringify(x) // a JSON string is a valid GraphQL string
/** One review with every pending line comment, as the single call the owner's press makes. Values are JSON-escaped literals; the enum and ids are validated by the route. */
export function reviewMutation(prId: string, event: Verdict, body: string, sha: string, comments: DraftComment[]): string {
  const threads = comments.map((c) => `{path:${lit(c.path)},line:${c.line},side:${c.side},body:${lit(c.body)}${c.startLine && c.startLine < c.line ? `,startLine:${c.startLine},startSide:${c.side}` : ''}}`).join(',')
  return `mutation{addPullRequestReview(input:{pullRequestId:${lit(prId)},event:${event},body:${lit(body)},commitOID:${lit(sha)},threads:[${threads}]}){pullRequestReview{id}}}`
}
export async function submitReview(ctx: Ctx, prId: string, event: Verdict, body: string, sha: string, comments: DraftComment[]): Promise<void> {
  await run(ctx, ['api', 'graphql', '-f', `query=${reviewMutation(prId, event, body, sha, comments)}`], true, 90_000)
}
