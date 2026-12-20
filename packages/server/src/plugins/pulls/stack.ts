// Stacked pull requests (T3 git-review-54): a PR's stack, Merge stack, Rebase stack, auto-merge for a stack. GitHub only, owner presses only.
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { getConfig, Q, run } from './ghrun.js'

export type StackMethod = 'merge' | 'squash' | 'rebase'
export type LayerState = 'open' | 'merged' | 'closed'
export interface StackLayer { number: number; title: string; draft: boolean; sha: string; branch: string; state: LayerState; url: string }
export interface Stack { number: number; base: string; url: string; layers: StackLayer[] }
export type StackAction = 'merge' | 'rebase' | 'auto-merge'
export interface StackIn { url: string; action: StackAction; method: StackMethod; heads: { number: number; sha: string }[]; id?: string }

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- GitHub JSON, read defensively below
const s = (x: unknown, n = 300): string => (typeof x === 'string' ? x.slice(0, n) : '')
const repoOf = (url: string): string => url.split('/').slice(3, 5).join('/')
const numOf = (url: string): number => Number(url.split('/').pop())

/** The first stack of GET repos/o/r/stacks?pull_request=N (an array, empty when the PR is in none). */
export function stackOf(raw: unknown, repo: string): Stack | null {
  const st = Array.isArray(raw) ? (raw[0] as J | undefined) : undefined
  if (!st || !Array.isArray(st.pull_requests)) return null
  return {
    number: Number(st.number) || 0, url: s(st.html_url ?? st.url, 400), base: s(typeof st.base === 'string' ? st.base : st.base?.ref, 200),
    layers: (st.pull_requests as J[]).filter((p) => Number.isInteger(p?.number)).map((p) => ({
      number: p.number as number, title: s(p.title), draft: !!p.draft, sha: s(p.head?.sha, 64), branch: s(p.head?.ref, 200),
      state: (p.merged_at ? 'merged' : s(p.state, 10) === 'closed' ? 'closed' : 'open') as LayerState, url: `https://github.com/${repo}/pull/${p.number}`,
    })),
  }
}

export type Blocker = 'not-in-stack' | 'no-open-layers' | 'closed-layers' | 'draft-layers' | 'missing-revisions' | null
/** The layers a merge through `number` lands, bottom first, and what stops it. */
export function mergeScope(st: Stack, number: number): { position: number; layers: StackLayer[]; blocker: Blocker } {
  const i = st.layers.findIndex((l) => l.number === number)
  const layers = st.layers.slice(0, i + 1).filter((l) => l.state !== 'merged')
  const blocker: Blocker = i < 0 ? 'not-in-stack' : st.layers[i]!.state !== 'open' || !layers.length ? 'no-open-layers' : layers.some((l) => l.state !== 'open') ? 'closed-layers'
    : layers.some((l) => l.draft) ? 'draft-layers' : layers.some((l) => !l.sha) ? 'missing-revisions' : null
  return { position: i + 1, layers, blocker }
}
const BLOCKED: Record<Exclude<Blocker, null>, string> = { 'not-in-stack': 'This pull request is not in the stack any more.', 'no-open-layers': 'No open layer to merge.', 'closed-layers': 'A layer below is closed.', 'draft-layers': 'A layer is a draft.', 'missing-revisions': 'GitHub gave no head for a layer.' }

export async function viewStack(ctx: Ctx, url: string): Promise<Stack | null> {
  const repo = repoOf(url)
  let raw: unknown
  try { raw = JSON.parse(await run(ctx, ['api', `repos/${repo}/stacks?pull_request=${numOf(url)}`])) } catch { return null } // a host without stacks answers 404: no stack
  return stackOf(raw, repo)
}

/** One layer rebased onto the one below, bottom first, with the heads it was built from; stops at the first conflict. Git is injected so a test can fake it. */
export type Git = (args: string[], okNonZero?: boolean) => Promise<{ code: number; out: string }>
export class StackStop extends Error { constructor(msg: string, readonly completed: number) { super(msg) } }
export async function cascadeRebase(git: Git, base: string, layers: { number: number; branch: string; sha: string }[], mergedHead?: string): Promise<number> {
  if (!layers.length) return 0
  await git(['init', '--quiet'])
  await git(['remote', 'add', 'origin', '__REMOTE__'])
  await git(['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`, ...layers.map((l) => `+refs/heads/${l.branch}:refs/remotes/origin/${l.branch}`)])
  let parentOld = `origin/${base}`
  let parentNew = `origin/${base}`
  // A squash or rebase merge leaves the merged layer's commits outside the base's history: its last head is the fork point when the bottom layer still holds it.
  const merged = mergedHead && (await git(['merge-base', '--is-ancestor', mergedHead, layers[0]!.sha], true)).code === 0 ? mergedHead : undefined
  for (const [i, l] of layers.entries()) {
    const upstream = i === 0 ? (merged ?? (await git(['merge-base', parentOld, l.sha])).out.trim()) : parentOld
    await git(['checkout', '--quiet', '--detach', l.sha])
    const r = await git(['rebase', '--quiet', '--onto', parentNew, upstream], true)
    if (r.code !== 0) {
      const conflict = (await git(['ls-files', '--unmerged'], true)).out.trim() !== ''
      await git(['rebase', '--abort'], true)
      throw new StackStop(conflict ? `PR #${l.number} conflicts with the layer below it. ${i} layers were rebased; resolve #${l.number} by hand and push.` : `Stack rebase stopped at PR #${l.number}. ${i} layers were rebased.`, i)
    }
    const now = (await git(['rev-parse', 'HEAD'])).out.trim()
    if (now !== l.sha) await git(['push', '--quiet', `--force-with-lease=refs/heads/${l.branch}:${l.sha}`, 'origin', `${now}:refs/heads/${l.branch}`])
    parentOld = l.sha
    parentNew = now
  }
  return layers.length
}

const exec = promisify(execFile)
/** A throwaway clone-less repo: nothing in the owner's checkout is touched. gh is the credential helper, so no token is read here. */
async function rebaseOnGitHub(repo: string, base: string, layers: { number: number; branch: string; sha: string }[], mergedHead?: string): Promise<number> {
  const dir = await mkdtemp(join(tmpdir(), 'boathouse-stack-'))
  const remote = `https://github.com/${repo}.git`
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', GIT_CONFIG_COUNT: '5', GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: '', GIT_CONFIG_KEY_1: 'credential.helper', GIT_CONFIG_VALUE_1: '!gh auth git-credential', GIT_CONFIG_KEY_2: 'user.name', GIT_CONFIG_VALUE_2: 'Boathouse', GIT_CONFIG_KEY_3: 'user.email', GIT_CONFIG_VALUE_3: 'noreply@boathouse.local', GIT_CONFIG_KEY_4: 'commit.gpgsign', GIT_CONFIG_VALUE_4: 'false' }
  const git: Git = async (args, okNonZero) => {
    try { return { code: 0, out: String((await exec('git', args.map((a) => (a === '__REMOTE__' ? remote : a)), { cwd: dir, env, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 })).stdout) } }
    catch (e) { const x = e as { code?: number; stdout?: string; stderr?: string }; if (okNonZero) return { code: typeof x.code === 'number' ? x.code : 1, out: String(x.stdout ?? '') }; throw new Error(String(x.stderr ?? e).split('\n')[0]!.slice(0, 200)) }
  }
  try { return await cascadeRebase(git, base, layers, mergedHead) }
  catch (e) { if (e instanceof StackStop) throw new HttpError(409, e.message); throw new HttpError(503, `Stack rebase failed: ${(e as Error).message}. Check write access and fork maintainer permissions. Earlier updates remain on GitHub.`) }
  finally { await rm(dir, { recursive: true, force: true }).catch(() => {}) }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** Merge stack: GitHub's async stack merge, polled up to five minutes. */
export async function mergeAsync(ctx: Ctx, url: string, method: StackMethod, sha: string, wait: (ms: number) => Promise<void> = sleep, now: () => number = Date.now): Promise<void> {
  const repo = repoOf(url)
  const path = `repos/${repo}/pulls/${numOf(url)}/merge-async`
  const read = (raw: string): { status: string; uuid: string } => {
    try { const j = JSON.parse(raw) as J; return { status: s(j.status, 20), uuid: s(j.details?.uuid, 80) } } catch { throw new HttpError(503, 'GitHub returned an unreadable stack merge response.') }
  }
  let r = read(await run(ctx, ['api', '-X', 'PUT', path, '-f', `merge_method=${method}`, '-f', 'merge_action=default', '-f', `sha=${sha}`], true, 60_000))
  const deadline = now() + 5 * 60_000
  for (let i = 0; r.status === 'pending' && now() < deadline; i++) {
    if (!/^[\w-]{1,80}$/.test(r.uuid)) throw new HttpError(503, 'GitHub returned an unreadable stack merge response.')
    await wait(Math.min(1000 * 2 ** i, 10_000))
    r = read(await run(ctx, ['api', `${path}/${r.uuid}`]))
  }
  if (r.status === 'pending') throw new HttpError(503, 'The merge is still running on GitHub. Check its status there before submitting another request.')
  if (r.status === 'failed') throw new HttpError(503, "GitHub refused the stack merge. Check the stack's branch rules and merge requirements.")
}

export async function stackAct(ctx: Ctx, a: StackIn): Promise<{ landed: number }> {
  const number = numOf(a.url)
  const st = await viewStack(ctx, a.url)
  const i = st?.layers.findIndex((l) => l.number === number) ?? -1
  if (!st || i < 0) throw new HttpError(409, 'The stack changed. Refresh it before trying again.')
  const changed = (): never => { throw new HttpError(409, 'The stack changed. Refresh it before trying again.') }
  const heads = (open: StackLayer[]): void => { // what the owner saw is what lands
    if (a.heads.length !== open.length || open.some((l) => !a.heads.some((h) => h.number === l.number && h.sha === l.sha))) changed()
  }
  if (a.action === 'rebase') {
    if (i !== st.layers.length - 1) return changed() // a restack runs from the top layer
    const open = st.layers.filter((l) => l.state !== 'merged')
    if (!open.length || open.some((l) => l.state !== 'open')) throw new HttpError(400, 'This operation is not supported for this stack.')
    heads(open)
    const c = getConfig(ctx)
    if (c.mode !== 'off' && c.machineId && !(await import('../claude-code/machines.js')).isServerMachine(ctx, c.machineId)) throw new HttpError(400, 'Rebase stack runs on this computer; switch the GitHub computer in Settings back to it first.')
    const first = st.layers.indexOf(open[0]!)
    return { landed: await rebaseOnGitHub(repoOf(a.url), st.base, open.map((l) => ({ number: l.number, branch: l.branch, sha: l.sha })), first > 0 ? st.layers[first - 1]!.sha || undefined : undefined) }
  }
  const sc = mergeScope(st, number)
  if (sc.blocker) throw new HttpError(400, BLOCKED[sc.blocker])
  heads(sc.layers)
  const sha = st.layers[i]!.sha
  if (a.action === 'auto-merge') {
    if (!a.id || !/^[\w=+/-]{1,120}$/.test(a.id)) throw new HttpError(400, 'Needs the pull request id')
    try { await run(ctx, ['api', 'graphql', '-f', `query=${Q.autoStack}`, '-f', `id=${a.id}`, '-f', `m=${a.method.toUpperCase()}`, '-f', `oid=${sha}`], true, 60_000); return { landed: 0 } }
    catch (e) { if (!/already mergeable/i.test(String((e as { stderr?: unknown }).stderr ?? (e as Error).message))) throw e } // like `gh pr merge --auto`: a stack that can merge now merges
  }
  await mergeAsync(ctx, a.url, a.method, sha)
  return { landed: sc.layers.length }
}
