import type { CodeCommandsRes, EngineCommand } from '@boathouse/protocol'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Hono } from 'hono'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { listFiles } from './attach.js'
import { isServerMachine } from './machines.js'
import { remoteRepoFiles } from './remotefiles.js'
import { repoOf } from './store.js'
import { folderCaps } from './caps.js'

/**
 * The "/" menu's skills and commands for Claude Code (read-only, names and one-line descriptions only): a repo's `.claude/skills/<name>/SKILL.md` and
 * `.claude/commands/**.md`, then the owner's own in `~/.claude`. A repo's files must stay inside that repo (a link out is skipped); the owner's own folder may use links,
 * as installed skills do. Nothing is run and no file body is returned.
 */
const NAME = /^[A-Za-z0-9][\w:.-]{0,63}$/
const MAX = 300

const head = (file: string): string => {
  const fd = fs.openSync(file, 'r')
  try { const b = Buffer.alloc(4096); return b.subarray(0, fs.readSync(fd, b, 0, b.length, 0)).toString('utf8') } finally { fs.closeSync(fd) }
}
/** `name` and `description` from the file's frontmatter; the description falls back to the first prose line. A folded or block value (`>`, `|`) takes its first indented line. */
export function readMeta(text: string): { name?: string; desc: string } {
  const t = text.replace(/\r/g, '')
  let name: string | undefined, desc = '', body = t
  const m = /^---\n([\s\S]*?)\n---(\n|$)/.exec(t)
  if (m) {
    body = t.slice(m[0].length)
    const lines = m[1]!.split('\n')
    const val = (k: string): string | undefined => {
      const i = lines.findIndex((l) => l.toLowerCase().startsWith(`${k}:`))
      if (i < 0) return undefined
      let v = lines[i]!.slice(k.length + 1).trim()
      if (/^[>|][+-]?$/.test(v)) v = (lines.slice(i + 1).find((l) => /^\s+\S/.test(l)) ?? '').trim()
      return v.replace(/^(["'])(.*)\1$/, '$2')
    }
    name = val('name'); desc = val('description') ?? ''
  }
  if (!desc) desc = body.split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).find((l) => l && !l.startsWith('<')) ?? ''
  return { ...(name ? { name } : {}), desc: desc.replace(/\s+/g, ' ').slice(0, 160) }
}

const real = (p: string): string | undefined => { try { return fs.realpathSync(p) } catch { return undefined } }
const within = (p: string, d: string): boolean => p === d || p.startsWith(d + path.sep)

function scan(dir: string, scope: 'repo' | 'user', out: EngineCommand[], repoReal?: string): void {
  const root = real(dir)
  if (!root) return
  if (scope === 'repo' && (!repoReal || !within(root, repoReal))) return // a repo whose .claude is a symlink out of the repo lists nothing
  const ok = (f: string): string | undefined => { const r = real(f); return r && (scope === 'user' || within(r, root)) ? r : undefined }
  const push = (name: string, file: string, source: EngineCommand['source']): void => {
    if (out.length >= MAX || !NAME.test(name)) return
    const r = ok(file)
    if (!r) return
    try { if (!fs.statSync(r).isFile()) return; const meta = readMeta(head(r)); out.push({ name: source === 'skill' && meta.name && NAME.test(meta.name) ? meta.name : name, desc: meta.desc, source, scope }) } catch { /* unreadable: not listed */ }
  }
  const skills = path.join(root, 'skills')
  try { for (const e of fs.readdirSync(skills).sort()) if (!e.startsWith('.')) push(e, path.join(skills, e, 'SKILL.md'), 'skill') } catch { /* no skills folder */ }
  const walk = (d: string, prefix: string, depth: number): void => {
    let names: string[]
    try { names = fs.readdirSync(d).sort() } catch { return }
    for (const e of names) {
      if (e.startsWith('.')) continue
      const f = path.join(d, e)
      let st: fs.Stats
      try { st = scope === 'repo' ? fs.lstatSync(f) : fs.statSync(f) } catch { continue } // a repo's directory links are never followed (a symlinked file still has to resolve inside the repo, see ok())
      if (st.isSymbolicLink() && scope === 'repo') { try { if (fs.statSync(f).isDirectory()) continue } catch { continue } }
      if (st.isDirectory()) { if (depth < 3) walk(f, `${prefix}${e}:`, depth + 1) } else if (e.endsWith('.md')) push(`${prefix}${e.slice(0, -3)}`, f, 'command')
    }
  }
  walk(path.join(root, 'commands'), '', 0)
}

/** Repo first, then the owner's; a name already listed is not listed twice. */
export function listEngineCommands(o: { repoPath?: string; claudeDir: string }): EngineCommand[] {
  const out: EngineCommand[] = []
  if (o.repoPath) scan(path.join(o.repoPath, '.claude'), 'repo', out, real(o.repoPath))
  scan(o.claudeDir, 'user', out)
  const seen = new Set<string>()
  return out.filter((c) => (seen.has(c.name) ? false : (seen.add(c.name), true)))
}

export const claudeDirOf = (): string => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')

export function commandRoutes(app: Hono, ctx: Ctx): void {
  // ?repoId=: a repo's skills and commands plus the owner's own (omit, or a scratch session: the owner's only).
  app.get('/api/claude-code/commands', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const id = c.req.query('repoId')
    const repo = id ? repoOf(ctx, id) : undefined
    const files = listEngineCommands({ ...(repo ? { repoPath: repo.path } : {}), claudeDir: claudeDirOf() })
    // Then what Claude Code itself reports (its built-ins, plugin commands, bundled skills): discovery, not a list. A slow or failed ask leaves the files.
    const caps = await Promise.race([folderCaps(ctx, repo?.path).catch(() => undefined), new Promise<undefined>((r) => setTimeout(() => r(undefined), 8000).unref())])
    const seen = new Set(files.map((f) => f.name))
    const own = (caps?.commands ?? []).filter((x) => !seen.has(x.name)).map((x): EngineCommand => ({ name: x.name, desc: x.description ?? '', source: 'builtin', scope: 'claude', ...(x.hint ? { arg: x.hint } : {}) }))
    return c.json({ commands: [...files, ...own] } satisfies CodeCommandsRes)
  })
  // The @ list on the start page: files of a repo's checkout (tracked and new, never ignored, secrets removed, as the session box's list).
  app.get('/api/claude-code/repos/:id/files', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const repo = repoOf(ctx, c.req.param('id'))
    if (!repo) throw new HttpError(404, 'No such project')
    const q = (c.req.query('q') ?? '').slice(0, 200)
    if (!isServerMachine(ctx, repo.machineId)) return c.json({ files: await remoteRepoFiles(ctx, repo.machineId!, repo.path, q).catch(() => []) }) // that folder is on another computer
    return c.json({ files: await listFiles(repo.path, q).catch(() => []) })
  })
}
