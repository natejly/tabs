import type { CodeForge, CodeResult } from '@boathouse/protocol'
import { req } from '../../../api'

/** `/commit` and `/pr` for an engine whose worker cannot touch .git (Codex): the same owner-only server routes the old Git buttons used (routes.git.ts), so the same checks apply. The press is the approval, so no card. Each returns one status line, or throws the server's reason. */
interface GitView {
  branch?: string
  forge: { kind: CodeForge; noun: string }
  changed: { path: string; secret: boolean; status?: string; add?: number; del?: number }[]
  pr?: CodeResult['pr']
  can: { commit?: string; push?: string; pr?: string }
  ahead?: number
  behind?: number
}
const B = (id: string) => `/api/claude-code/sessions/${encodeURIComponent(id)}/git`
const api = {
  view: (id: string) => req<GitView>('GET', B(id)),
  message: (id: string, paths: string[]) => req<{ message: string }>('POST', `${B(id)}/message`, { paths }),
  commit: (id: string, b: { message: string; paths: string[]; seen: string[] }) => req<{ line: string }>('POST', `${B(id)}/commit`, b),
  prText: (id: string) => req<{ title: string; body: string; generated: boolean }>('POST', `${B(id)}/pr-text`, {}),
  push: (id: string) => req<{ line: string }>('POST', `${B(id)}/push`, {}),
  pr: (id: string, b: { title: string; body: string; draft: boolean }) => req<{ line: string }>('POST', `${B(id)}/pr`, b),
}
const plain = (line: string): string => line.replace(/^Owner /, '')

/** Commit the ticked files (`only`, default every changed file) except likely secrets, with `message` or a generated one. */
export async function gitCommit(id: string, message: string, only?: string[], seen?: string[]): Promise<string> {
  const v = await api.view(id)
  if (v.can.commit) throw new Error(v.can.commit)
  const paths = v.changed.filter((f) => !f.secret && (!only || only.includes(f.path))).map((f) => f.path)
  if (!paths.length) throw new Error('Only files that look like secrets changed, so nothing was committed.')
  const skipped = v.changed.length - paths.length
  const msg = message || (await api.message(id, paths)).message
  const { line } = await api.commit(id, { message: msg, paths, seen: seen ?? v.changed.map((f) => f.path) }) // seen: what the owner was shown (the sheet's draft), so a file the agent wrote since is refused, not committed unseen
  return plain(line) + (skipped ? ` (${skipped} file${skipped === 1 ? '' : 's'} that look like secrets left out)` : '')
}

/** Push the branch if needed, then open the PR (title: `title`, else the session's). */
export async function gitPr(id: string, title: string, sessionTitle: string): Promise<string> {
  let v = await api.view(id)
  if (v.pr?.state === 'open') return `${v.forge.noun[0]!.toUpperCase()}${v.forge.noun.slice(1)} #${v.pr.number} is already open: ${v.pr.url}`
  if (v.can.pr && !v.can.push) { await api.push(id); v = await api.view(id) } // not on origin yet: push first
  if (v.can.pr) throw new Error(v.can.pr)
  const text = title ? undefined : await api.prText(id).catch(() => undefined) // Tabs-opened PRs get a written title and description, not the session title and an empty body
  return plain((await api.pr(id, { title: title || text?.title || sessionTitle, body: text?.body ?? '', draft: false })).line)
}

/** The panel's git state (what can be done now, with the reason when it cannot) and a plain push. */
export const gitState = (id: string) => api.view(id)
export async function gitPush(id: string): Promise<string> {
  const v = await api.view(id)
  if (v.can.push) throw new Error(v.can.push)
  return plain((await api.push(id)).line)
}

/** What the commit sheet shows before anything is committed: the generated message, the files that would go in (likely secrets left out) and why each later step could not run. Nothing is changed. */
export async function gitDraft(id: string): Promise<{ message: string; files: number; list: { path: string; status?: string; secret: boolean; add?: number; del?: number }[]; secrets: number; can: GitView['can']; noun: string; branch?: string }> {
  const v = await api.view(id)
  const paths = v.changed.filter((f) => !f.secret).map((f) => f.path)
  const message = paths.length && !v.can.commit ? (await api.message(id, paths).catch(() => ({ message: '' }))).message : ''
  return { message, files: paths.length, list: v.changed, secrets: v.changed.length - paths.length, can: v.can, noun: v.forge.noun, ...(v.branch ? { branch: v.branch } : {}) }
}
