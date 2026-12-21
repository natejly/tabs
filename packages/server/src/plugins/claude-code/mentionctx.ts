import type { CodeMentionPr } from '@boathouse/protocol'
import { gh } from './gh.js'
import { detectForge, forgeOf, forgeOff, remoteOf } from './forge/index.js'

/** Model ids and PR numbers a message names (`@model`, `#123`) as the lines that ride it to the agent. Pure: ids are checked here, never trusted from the client. */
export function mentionTail(models: readonly string[] = [], prs: readonly number[] = [], machines: readonly string[] = []): string {
  const m = [...new Set(models)].filter((x) => /^[\w.:/\-]{1,80}$/.test(x)).slice(0, 4)
  const p = [...new Set(prs)].filter((n) => Number.isInteger(n) && n > 0).slice(0, 6)
  return [
    m.length ? `The owner named ${m.map((x) => `\`${x}\``).join(', ')} with @: use ${m.length > 1 ? 'those models' : 'that model'} for any work you hand to another agent this turn. Your own model does not change.` : '',
    machines.length ? `The owner named the computer${machines.length > 1 ? 's' : ''} ${machines.map((x) => `"${x.replace(/[\r\n"`]/g, ' ').slice(0, 60)}"`).join(', ')} with @: it is where they want ${machines.length > 1 ? 'them' : 'it'} considered for this turn. Nothing moves there unless they ask.` : '',
    p.length ? `The owner referenced pull request${p.length > 1 ? 's' : ''} ${p.map((n) => `#${n}`).join(', ')} of this repository: read ${p.length > 1 ? 'them' : 'it'} with the forge CLI when needed.` : '',
  ].filter(Boolean).join('\n\n')
}

/** Rank a query over a list: digits match the number's start, words must all appear in the title. */
export function filterPrs(all: readonly CodeMentionPr[], q: string): CodeMentionPr[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  return all.filter((p) => words.every((w) => (/^\d+$/.test(w) ? String(p.number).startsWith(w) : p.title.toLowerCase().includes(w)))).slice(0, 8)
}

/** Open pull requests of the repo at `cwd`: GitHub through gh, GitLab, Azure DevOps and Forgejo through their own CLI's list command (Bitbucket has none, so an empty list). */
export async function recentPrs(cwd: string, q: string): Promise<CodeMentionPr[]> {
  const kind = detectForge(await remoteOf(cwd))
  if (kind !== 'github') {
    const f = forgeOf(kind)
    if (!f.list || forgeOff(kind)) return []
    return filterPrs((await f.list(cwd, await remoteOf(cwd))).map((r) => ({ number: r.number, title: r.title.slice(0, 120) })), q)
  }
  const rows = JSON.parse(await gh(['pr', 'list', '--state', 'open', '--limit', '40', '--json', 'number,title'], cwd)) as { number: number; title: string }[]
  return filterPrs(rows.map((r) => ({ number: r.number, title: String(r.title).slice(0, 120) })), q)
}
