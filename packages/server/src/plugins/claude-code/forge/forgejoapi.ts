// Forgejo / Gitea pull request diff, review threads, line comments and Actions logs/re-run through `tea api` (T3 git-review-52/53). Fixed endpoint templates on `repos/<owner>/<repo>` (taken from origin, never from the Bot). Unverified: no Forgejo account here, and `tea api` plus the Actions endpoints depend on the server and tea version.
import type { Pat } from './cli.js'
import type { Forge, Remote } from './types.js'

type Run = (args: string[], cwd?: string, timeout?: number) => Promise<string>
const R = '[\\w.-]+/[\\w.-]+'
const ep = (tail: string): Pat => { const r = new RegExp(`^repos/${R}/${tail}$`); return (a) => r.test(a) }
const body = (cap: number): Pat => (a) => a.startsWith('{') && a.length <= cap && !a.includes('\0')
const N = '\\d{1,9}'

export const FORGEJO_API: Pat[][] = [
  ['api', ep(`pulls/${N}`)], ['api', ep(`pulls/${N}\\.diff`)], ['api', ep(`pulls/${N}/reviews`)], ['api', ep(`pulls/${N}/reviews/\\d{1,12}/comments`)],
  ['api', '-X', 'POST', ep(`pulls/${N}/reviews`), '-d', body(60_000)],
  ['api', '-X', 'POST', ep('pulls/comments/\\d{1,12}/(resolve|unresolve)')],
  ['api', ep('actions/tasks\\?limit=50')],
  ['api', ep('actions/jobs/\\d{1,12}/logs')],
  ['api', '-X', 'POST', ep('actions/runs/\\d{1,12}/rerun')],
]

/** `owner/repo` from where origin points. */
export function repoPath(remote?: Remote): string {
  const p = (remote?.path ?? '').replace(/^\/+/, '')
  if (!new RegExp(`^${R}$`).test(p)) throw new Error('this folder has no origin on a Forgejo server Tabs can read an owner and repository from')
  return p
}
const one = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').slice(0, 500)
interface RC { id?: number; body?: string; path?: string; line?: number; position?: number; original_position?: number; user?: { login?: string }; resolver?: unknown; review_id?: number }

export function forgejoApi(tea: Run, num: (ref: string, remote?: { host: string }) => string) {
  const at = (ref: string, remote?: Remote): { r: string; n: string } => ({ r: repoPath(remote), n: num(ref, remote) })
  const get = async (path: string, cwd?: string, t = 30_000): Promise<string> => tea(['api', path], cwd, t)
  const post = (path: string, b: unknown, cwd?: string): Promise<string> => tea(['api', '-X', 'POST', path, '-d', JSON.stringify(b)], cwd, 30_000)
  const comments = async (r: string, n: string, cwd?: string): Promise<RC[]> => {
    const rs = JSON.parse(await get(`repos/${r}/pulls/${n}/reviews`, cwd)) as { id?: number }[]
    const all = await Promise.all((Array.isArray(rs) ? rs : []).filter((x) => typeof x.id === 'number').slice(0, 50).map(async (x) => JSON.parse(await get(`repos/${r}/pulls/${n}/reviews/${x.id}/comments`, cwd).catch(() => '[]')) as RC[]))
    return all.flat()
  }
  const lineOf = (c: RC): number | undefined => c.line || c.position || c.original_position || undefined
  return {
    review: {
      async diff(ref, cwd, remote) { const { r, n } = at(ref, remote); return (await get(`repos/${r}/pulls/${n}.diff`, cwd, 60_000)) || 'No changes.' },
      // A Gitea review comment has no thread id of its own: the comment that started the line is the thread, and a reply is one more comment on the same file and line.
      async threads(ref, cwd, remote) {
        const { r, n } = at(ref, remote)
        const cs = await comments(r, n, cwd)
        const groups = new Map<string, RC[]>()
        for (const c of cs) groups.set(`${c.path}:${lineOf(c) ?? '?'}`, [...(groups.get(`${c.path}:${lineOf(c) ?? '?'}`) ?? []), c])
        return [...groups.entries()].flatMap(([k, g]) => {
          const first = g.find((c) => typeof c.id === 'number')
          return first ? [[`${first.id} · ${k} · ${g.every((c) => c.resolver) ? 'resolved' : 'open'}`, ...g.map((c) => `  ${c.user?.login ?? '?'}: ${one(c.body)}`)].join('\n')] : []
        }).join('\n') || 'No threads.'
      },
      async reply(ref, thread, text, cwd, remote) {
        const { r, n } = at(ref, remote)
        if (!/^\d{1,12}$/.test(thread)) throw new Error('"thread" must be an id from threads')
        const c = (await comments(r, n, cwd)).find((x) => String(x.id) === thread)
        const line = c && lineOf(c)
        if (!c?.path || !line) throw new Error('that thread is not on this pull request')
        await post(`repos/${r}/pulls/${n}/reviews`, { event: 'COMMENT', body: '', comments: [{ path: c.path, body: text, new_position: line }] }, cwd)
      },
      async resolve(ref, thread, on, cwd, remote) {
        const { r } = at(ref, remote)
        if (!/^\d{1,12}$/.test(thread)) throw new Error('"thread" must be an id from threads')
        await tea(['api', '-X', 'POST', `repos/${r}/pulls/comments/${thread}/${on ? 'resolve' : 'unresolve'}`], cwd, 30_000)
      },
      async lineComment(ref, c, cwd, remote) {
        const { r, n } = at(ref, remote)
        await post(`repos/${r}/pulls/${n}/reviews`, { event: 'COMMENT', body: '', comments: [{ path: c.path, body: c.body, new_position: c.line }] }, cwd)
      },
    } satisfies NonNullable<Forge['review']>,
    ci: {
      async logs(ref, lines, cwd, remote) {
        const runs = await failed(ref, cwd, remote)
        if (!runs.length) return 'No failed runs for the current head.'
        const out: string[] = []
        for (const x of runs.slice(0, 3)) out.push(`--- ${x.name ?? 'run'} (${x.id}) ---`, (await get(`repos/${repoPath(remote)}/actions/jobs/${x.id}/logs`, cwd, 60_000).catch(() => '(the log could not be read)')).trimEnd().split('\n').slice(-lines).join('\n'))
        return out.join('\n')
      },
      async rerun(ref, cwd, remote) {
        const runs = await failed(ref, cwd, remote)
        for (const x of runs) await tea(['api', '-X', 'POST', `repos/${repoPath(remote)}/actions/runs/${x.id}/rerun`], cwd, 30_000)
        return runs.length ? `Re-running ${runs.map((x) => x.name ?? x.id).join(', ')}.` : 'No failed runs for the current head.'
      },
    } satisfies NonNullable<Forge['ci']>,
  }
  /** Failed Actions runs of this pull request's head commit. */
  async function failed(ref: string, cwd?: string, remote?: Remote): Promise<{ id: number; name?: string }[]> {
    const { r, n } = at(ref, remote)
    const head = (JSON.parse(await get(`repos/${r}/pulls/${n}`, cwd)) as { head?: { sha?: string } }).head?.sha
    if (!head) throw new Error('Forgejo did not say which commit the pull request is at')
    const j = JSON.parse(await get(`repos/${r}/actions/tasks?limit=50`, cwd)) as { workflow_runs?: { id?: number; name?: string; head_sha?: string; status?: string }[] }
    return (j.workflow_runs ?? []).filter((x): x is { id: number; name?: string; head_sha?: string; status?: string } => typeof x.id === 'number' && x.head_sha === head && ['failure', 'cancelled'].includes(String(x.status).toLowerCase()))
  }
}
