// GitLab merge request diff, discussions and line comments through `glab api` (T3 git-review-52/53). Fixed endpoint templates: the project is always `:fullpath` (glab fills it from the folder's remote), only a numeric iid and a hex discussion id are ever spliced in. Unverified: no GitLab account here.
import type { Pat } from './cli.js'
import type { Forge } from './types.js'

type Run = (args: string[], cwd?: string, timeout?: number) => Promise<string>
const MR = 'projects/:fullpath/merge_requests/\\d{1,9}'
const ep = (tail: string): Pat => { const r = new RegExp(`^${MR}${tail}$`); return (a) => r.test(a) }
const field = (key: string, max: number): Pat => (a) => a.startsWith(`${key}=`) && a.length <= max && !a.includes('\0')
const sha = (k: string): Pat => (a) => new RegExp(`^position\\[${k}\\]=[0-9a-f]{7,64}$`).test(a)
const DISC = '/discussions/[0-9a-f]{8,64}'

export const GITLAB_API: Pat[][] = [
  ['api', ep('')], ['api', ep('/changes')], ['api', ep('/discussions\\?per_page=100')],
  ['api', '-X', 'POST', ep(`${DISC}/notes`), '-f', field('body', 20_010)],
  ['api', '-X', 'PUT', ep(DISC), '-f', (a) => a === 'resolved=true' || a === 'resolved=false'],
  ['api', '-X', 'POST', ep('/discussions'), '-f', field('body', 20_010), '-f', 'position[position_type]=text', '-f', sha('base_sha'), '-f', sha('start_sha'), '-f', sha('head_sha'), '-f', field('position[new_path]', 520), '-f', (a) => /^position\[new_line\]=\d{1,7}$/.test(a)],
]

interface Note { body?: string; system?: boolean; resolvable?: boolean; resolved?: boolean; author?: { username?: string }; position?: { new_path?: string; new_line?: number; old_path?: string; old_line?: number } }
const one = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').slice(0, 500)

export const glabReview = (api: Run, iid: (ref: string, cwd?: string, remote?: { host: string }) => Promise<string>): NonNullable<Forge['review']> => {
  const mr = async (ref: string, cwd?: string, remote?: { host: string }): Promise<string> => `projects/:fullpath/merge_requests/${await iid(ref, cwd, remote)}`
  return {
    async diff(ref, cwd, remote) {
      const j = JSON.parse(await api(['api', `${await mr(ref, cwd, remote)}/changes`], cwd, 60_000)) as { changes?: { old_path?: string; new_path?: string; diff?: string }[] }
      return (j.changes ?? []).map((c) => `diff --git a/${c.old_path} b/${c.new_path}\n--- a/${c.old_path}\n+++ b/${c.new_path}\n${c.diff ?? ''}`).join('\n') || 'No changes.'
    },
    async threads(ref, cwd, remote) {
      const ds = JSON.parse(await api(['api', `${await mr(ref, cwd, remote)}/discussions?per_page=100`], cwd, 30_000)) as { id?: string; notes?: Note[] }[]
      return (Array.isArray(ds) ? ds : []).flatMap((d) => {
        const notes = (d.notes ?? []).filter((n) => !n.system)
        const first = notes[0]
        if (!d.id || !first) return []
        const state = first.resolvable ? (notes.every((n) => n.resolved !== false) ? 'resolved' : 'open') : 'open'
        const at = first.position ? `${first.position.new_path ?? first.position.old_path ?? '?'}:${first.position.new_line ?? first.position.old_line ?? '?'}` : 'general'
        return [[`${d.id} · ${at} · ${state}`, ...notes.map((n) => `  ${n.author?.username ?? '?'}: ${one(n.body)}`)].join('\n')]
      }).join('\n') || 'No threads.'
    },
    async reply(ref, thread, body, cwd, remote) { await api(['api', '-X', 'POST', `${await mr(ref, cwd, remote)}/discussions/${thread}/notes`, '-f', `body=${body}`], cwd, 30_000) },
    async resolve(ref, thread, on, cwd, remote) { await api(['api', '-X', 'PUT', `${await mr(ref, cwd, remote)}/discussions/${thread}`, '-f', `resolved=${on}`], cwd, 30_000) },
    async lineComment(ref, c, cwd, remote) {
      const base = await mr(ref, cwd, remote)
      const refs = (JSON.parse(await api(['api', base], cwd, 30_000)) as { diff_refs?: { base_sha?: string; start_sha?: string; head_sha?: string } }).diff_refs
      if (!refs?.base_sha || !refs.start_sha || !refs.head_sha) throw new Error('GitLab did not say which commits the merge request compares')
      await api(['api', '-X', 'POST', `${base}/discussions`, '-f', `body=${c.body}`, '-f', 'position[position_type]=text', '-f', `position[base_sha]=${refs.base_sha}`, '-f', `position[start_sha]=${refs.start_sha}`, '-f', `position[head_sha]=${refs.head_sha}`, '-f', `position[new_path]=${c.path}`, '-f', `position[new_line]=${c.line}`], cwd, 30_000)
    },
  }
}
