// tabs project: the folders Tabs may start coding sessions in.
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import type { CodeConfig, CodeRepo } from '@boathouse/protocol'
import { api, CliError, flags, out, printJson, type Conn, type Global } from './client.js'

export const PROJECT_USAGE = `tabs project <command>
  list                       the approved folders
  add <dir> [--label <name>] approve a folder (git or not) so sessions can run in it
  rename <project> <name>    <project> is an id, a name or a folder
  remove <project>           stop offering the folder (its sessions and files stay)`

/** A project by id, exact label (any case) or folder. Ambiguous or missing is an error that lists what exists. */
export function pick(repos: readonly CodeRepo[], q: string): CodeRepo {
  const abs = (() => { try { return realpathSync(resolve(q)) } catch { return resolve(q) } })()
  const hits = repos.filter((r) => r.id === q || r.path === abs || r.label.toLowerCase() === q.toLowerCase())
  if (hits.length === 1) return hits[0]!
  throw new CliError(hits.length ? `"${q}" matches ${hits.length} projects; use the id: ${hits.map((r) => r.id).join(', ')}` : `No project "${q}". Known: ${repos.map((r) => r.label).join(', ') || 'none'}`)
}

export async function project(argv: readonly string[], g: Global, c: () => Promise<Conn>): Promise<number> {
  const [sub, ...rest] = argv
  const path = '/api/claude-code/config'
  switch (sub) {
    case 'list': case 'ls': {
      const cfg = await api<CodeConfig>(await c(), 'GET', path)
      if (g.json) { printJson(cfg.repos); return 0 }
      if (!cfg.repos.length) out('No projects yet. Add one: tabs project add <dir>')
      for (const r of cfg.repos) out(`${r.id}  ${r.label}  ${r.path}${r.archived ? '  (archived)' : ''}`)
      return 0
    }
    case 'add': {
      const f = flags(rest, { options: { label: { type: 'string' } } })
      const dir = f.positionals[0]; if (!dir) throw new CliError('Usage: tabs project add <dir> [--label <name>]')
      let p: string
      try { p = realpathSync(resolve(dir)) } catch { throw new CliError(`${dir} is not a folder.`) }
      const r = await api<CodeConfig & { repoId: string }>(await c(), 'POST', '/api/claude-code/repos', { path: p, ...(f.values.label ? { label: f.values.label } : {}) })
      if (g.json) printJson({ id: r.repoId }); else out(`${r.repoId}  ${r.repos.find((x) => x.id === r.repoId)?.label ?? p}`)
      return 0
    }
    case 'rename': case 'remove': case 'rm': {
      const [q, name] = rest
      if (!q || (sub === 'rename' && !name?.trim())) throw new CliError(sub === 'rename' ? 'Usage: tabs project rename <project> <name>' : 'Usage: tabs project remove <project>')
      const conn = await c()
      const cfg = await api<CodeConfig>(conn, 'GET', path)
      const r = pick(cfg.repos, q)
      const repos = sub === 'rename' ? cfg.repos.map((x) => (x.id === r.id ? { ...x, label: name!.trim().slice(0, 80) } : x)) : cfg.repos.filter((x) => x.id !== r.id)
      await api(conn, 'PUT', path, { ...cfg, repos })
      out(sub === 'rename' ? `Renamed ${r.label} to ${name!.trim()}.` : `Removed ${r.label} (${r.path}); the folder itself is untouched.`)
      return 0
    }
    default: out(PROJECT_USAGE); return sub ? 2 : 0
  }
}
