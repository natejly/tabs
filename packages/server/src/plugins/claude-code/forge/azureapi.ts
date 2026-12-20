// Azure DevOps pull request diff, threads, line comments, comments and Pipelines logs/re-run through `az rest` (T3 git-review-52/53). `az` has no command for these, so each call is a fixed URL template on dev.azure.com or *.visualstudio.com (the only hosts `az rest` may send its token to), built from the repository URL `az repos pr show` returned. Unverified: no Azure DevOps account here.
import type { Pat } from './cli.js'
import type { Forge } from './types.js'

type Run = (args: string[], cwd?: string, timeout?: number) => Promise<string>
const GUID = '[0-9a-fA-F-]{36}'
const PROJ = `https://(?:dev\\.azure\\.com/[\\w.%-]{1,100}|[\\w-]{1,100}\\.visualstudio\\.com(?:/DefaultCollection)?)/${GUID}`
const RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798' // the Azure DevOps application id az asks a token for
const PR = `git/repositories/${GUID}/pullRequests/\\d{1,9}`
const V = '\\?api-version=7\\.1'
const url = (tail: string): Pat => { const r = new RegExp(`^${PROJ}/_apis/${tail}$`); return (a) => r.test(a) }
const json = (cap: number): Pat => (a) => a.startsWith('{') && a.length <= cap && !a.includes('\0')
const tail = ['--output', 'json', '--only-show-errors'] as const
const get = (t: string): Pat[] => ['rest', '--method', 'get', '--resource', RESOURCE, '--url', url(t), ...tail]
const send = (m: 'post' | 'patch', t: string, cap: number): Pat[] => ['rest', '--method', m, '--resource', RESOURCE, '--url', url(t), '--headers', 'Content-Type=application/json', '--body', json(cap), ...tail]

export const AZURE_API: Pat[][] = [
  get(`${PR}/threads${V}`), get(`${PR}/iterations${V}`), get(`${PR}/iterations/\\d{1,6}/changes\\?(?:\\$top=\\d{1,4}&)?api-version=7\\.1`),
  send('post', `${PR}/threads${V}`, 40_000), send('post', `${PR}/threads/\\d{1,9}/comments${V}`, 40_000), send('patch', `${PR}/threads/\\d{1,9}${V}`, 200),
  get(`build/builds\\?branchName=refs/pull/\\d{1,9}/merge&queryOrder=queueTimeDescending&\\$top=5&api-version=7\\.1`),
  get(`build/builds/\\d{1,12}/timeline${V}`), get(`build/builds/\\d{1,12}/logs/\\d{1,9}${V}`),
  send('post', `build/builds${V}`, 2_000),
]

export interface AzScope { proj: string; repo: string; id: string }
/** The project URL and repository id out of `repository.url` of `az repos pr show`; anything off the two Azure hosts is refused. */
export function azScope(repoUrl: unknown, id: string): AzScope {
  const m = new RegExp(`^(${PROJ})/_apis/git/repositories/(${GUID})$`).exec(String(repoUrl))
  if (!m) throw new Error('Azure DevOps did not say where this repository lives (expected a dev.azure.com or visualstudio.com address)')
  return { proj: m[1]!, repo: m[2]!, id }
}
const note = (s: string): string => s.replace(/\s+/g, ' ').slice(0, 500)
/** az prints a text body as a JSON string. */
const textOf = (out: string): string => { const t = out.trim(); if (t.startsWith('"')) { try { return String(JSON.parse(t)) } catch { /* plain text */ } } return out }
const OPEN = new Set(['active', 'pending', 'unknown', ''])
const CHANGE: Record<string, string> = { add: 'A', edit: 'M', delete: 'D', rename: 'R', 'edit, rename': 'R' }

export function azureApi(az: Run, scope: (ref: string, cwd?: string, remote?: { host: string }) => Promise<AzScope>) {
  const call = async (m: 'get' | 'post' | 'patch', u: string, body: unknown, cwd?: string, t = 30_000): Promise<string> =>
    az(['rest', '--method', m, '--resource', RESOURCE, '--url', u, ...(m === 'get' ? [] : ['--headers', 'Content-Type=application/json', '--body', JSON.stringify(body)]), ...tail], cwd, t)
  const prUrl = (s: AzScope, t: string): string => `${s.proj}/_apis/git/repositories/${s.repo}/pullRequests/${s.id}/${t}api-version=7.1`
  const q = (s: AzScope, t: string, cwd?: string): Promise<string> => call('get', prUrl(s, `${t}?`), undefined, cwd)
  const make = (content: string, parent: number) => ({ parentCommentId: parent, content, commentType: 1 })
  return {
    /** A comment on the pull request itself (az has no command for it). */
    async comment(ref: string, body: string, cwd?: string, remote?: { host: string }): Promise<void> {
      const s = await scope(ref, cwd, remote)
      await call('post', prUrl(s, 'threads?'), { comments: [make(body, 0)], status: 'active' }, cwd)
    },
    review: {
      // ponytail: Azure DevOps has no unified-diff endpoint (the web page computes it), so the diff is the changed files with their change type; read a file's text from the checkout.
      async diff(ref, cwd, remote) {
        const s = await scope(ref, cwd, remote)
        const its = (JSON.parse(await q(s, 'iterations', cwd)) as { value?: { id?: number }[] }).value ?? []
        const last = Math.max(0, ...its.map((x) => Number(x.id) || 0))
        if (!last) return 'No changes.'
        const ch = (JSON.parse(await call('get', prUrl(s, `iterations/${last}/changes?$top=500&`), undefined, cwd, 60_000)) as { changeEntries?: { changeType?: string; item?: { path?: string } }[] }).changeEntries ?? []
        return ch.map((c) => `${CHANGE[String(c.changeType).toLowerCase()] ?? '?'} ${c.item?.path ?? '?'}`).join('\n') || 'No changes.'
      },
      async threads(ref, cwd, remote) {
        const s = await scope(ref, cwd, remote)
        type T = { id?: number; status?: string; isDeleted?: boolean; threadContext?: { filePath?: string; rightFileStart?: { line?: number } }; comments?: { content?: string; commentType?: string; isDeleted?: boolean; author?: { displayName?: string } }[] }
        const th = (JSON.parse(await q(s, 'threads', cwd)) as { value?: T[] }).value ?? []
        return th.flatMap((t) => {
          const cs = (t.comments ?? []).filter((c) => c.commentType !== 'system' && !c.isDeleted)
          if (t.isDeleted || !cs.length || typeof t.id !== 'number') return []
          return [[`${t.id} · ${t.threadContext?.filePath ? `${t.threadContext.filePath}:${t.threadContext.rightFileStart?.line ?? '?'}` : 'general'} · ${OPEN.has(String(t.status ?? '').toLowerCase()) ? 'open' : 'resolved'}`, ...cs.map((c) => `  ${c.author?.displayName ?? '?'}: ${note(String(c.content ?? ''))}`)].join('\n')]
        }).join('\n') || 'No threads.'
      },
      async reply(ref, thread, body, cwd, remote) {
        if (!/^\d{1,9}$/.test(thread)) throw new Error('"thread" must be an id from threads')
        await call('post', prUrl(await scope(ref, cwd, remote), `threads/${thread}/comments?`), make(body, 1), cwd)
      },
      async resolve(ref, thread, on, cwd, remote) {
        if (!/^\d{1,9}$/.test(thread)) throw new Error('"thread" must be an id from threads')
        await call('patch', prUrl(await scope(ref, cwd, remote), `threads/${thread}?`), { status: on ? 'closed' : 'active' }, cwd)
      },
      async lineComment(ref, c, cwd, remote) {
        const pos = { line: c.line, offset: 1 }
        await call('post', prUrl(await scope(ref, cwd, remote), 'threads?'), { comments: [make(c.body, 0)], status: 'active', threadContext: { filePath: c.path.startsWith('/') ? c.path : `/${c.path}`, rightFileStart: pos, rightFileEnd: { line: c.line, offset: 2 } } }, cwd)
      },
    } satisfies Forge['review'],
    ci: {
      async logs(ref, n, cwd, remote) {
        const s = await scope(ref, cwd, remote)
        const b = await latestBuild(call, s, cwd)
        if (!b) return 'No pipeline runs for this pull request.'
        const tl = (JSON.parse(await call('get', `${s.proj}/_apis/build/builds/${b.id}/timeline?api-version=7.1`, undefined, cwd)) as { records?: { name?: string; result?: string; type?: string; log?: { id?: number } }[] }).records ?? []
        const bad = tl.filter((r) => String(r.result).toLowerCase() === 'failed' && typeof r.log?.id === 'number' && r.type !== 'Stage' && r.type !== 'Phase').slice(0, 3)
        if (!bad.length) return `Run ${b.id} (${b.result ?? b.status ?? 'unknown'}): no failed steps with a log.`
        const out: string[] = []
        for (const r of bad) out.push(`--- ${r.name} (run ${b.id}, log ${r.log!.id}) ---`, textOf(await call('get', `${s.proj}/_apis/build/builds/${b.id}/logs/${r.log!.id}?api-version=7.1`, undefined, cwd, 60_000).catch(() => '(the log could not be read)')).trimEnd().split('\n').slice(-n).join('\n'))
        return out.join('\n')
      },
      async rerun(ref, cwd, remote) {
        const s = await scope(ref, cwd, remote)
        const b = await latestBuild(call, s, cwd)
        if (!b) return 'No pipeline runs for this pull request.'
        if (String(b.result).toLowerCase() === 'succeeded') return 'The latest run passed; nothing to re-run.'
        if (typeof b.definition?.id !== 'number' || !b.sourceBranch) throw new Error('Azure DevOps did not say which pipeline that run belongs to')
        await call('post', `${s.proj}/_apis/build/builds?api-version=7.1`, { definition: { id: b.definition.id }, sourceBranch: b.sourceBranch }, cwd, 30_000)
        return `Queued a new run of ${b.definition.name ?? `pipeline ${b.definition.id}`}.`
      },
    } satisfies NonNullable<Forge['ci']>,
  }
}

interface Build { id?: number; result?: string; status?: string; sourceBranch?: string; definition?: { id?: number; name?: string } }
async function latestBuild(call: (m: 'get', u: string, b: undefined, cwd?: string, t?: number) => Promise<string>, s: AzScope, cwd?: string): Promise<(Build & { id: number }) | undefined> {
  const list = (JSON.parse(await call('get', `${s.proj}/_apis/build/builds?branchName=refs/pull/${s.id}/merge&queryOrder=queueTimeDescending&$top=5&api-version=7.1`, undefined, cwd)) as { value?: Build[] }).value ?? []
  return list.find((b): b is Build & { id: number } => typeof b.id === 'number')
}
