import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CodeSetup } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { openRegular, readPlain } from '../../regularfile.js'
import { HttpError } from '../../util.js'
import { claudeConfigRoot } from './profiles.js'
import { real } from './realpath.js'
import { save } from './save.js'
import { originOf, useGlobalSetup, type Rec } from './store.js'
import { childEnv } from './term.js'

/**
 * The Claude Code setup a session runs with, read from the files themselves (Claude Code's own /memory, /hooks, /permissions and /agents views):
 * memory files (CLAUDE.md at user, project and local scope), hooks and permission rules from each settings file, and custom agents.
 * Owner only (the routes say so): the user-level files live in ~/.claude, which no worker or Bot may read.
 */
type Scope = 'user' | 'project' | 'local'
// A session can leave anything at these names in its folder. A link is followed (CLAUDE.md is often one, and only the owner sees this), a pipe is not waited for.
const readJson = (f: string): Record<string, unknown> => { try { const j = JSON.parse(readPlain(f, 4_000_000)) as unknown; return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : {} } catch { return {} } }
export const userRootOf = (ctx: Ctx, s: Pick<Rec, 'profile' | 'engine'>): string => claudeConfigRoot(ctx, s, os.homedir())
const settingsFiles = (ctx: Ctx, s: Rec): Record<Scope, string> => ({ user: path.join(userRootOf(ctx, s), 'settings.json'), project: path.join(s.cwd, '.claude', 'settings.json'), local: path.join(s.cwd, '.claude', 'settings.local.json') })
export const memoryFiles = (ctx: Ctx, s: Rec): { scope: Scope; path: string }[] => [
  { scope: 'user', path: path.join(userRootOf(ctx, s), 'CLAUDE.md') },
  { scope: 'project', path: path.join(s.cwd, 'CLAUDE.md') },
  { scope: 'project', path: path.join(s.cwd, '.claude', 'CLAUDE.md') },
  { scope: 'local', path: path.join(s.cwd, 'CLAUDE.local.md') },
]
/** The user-level setup loads for an untainted session the owner started, and for Bot sessions only with global setup on (runner.plainClaude / isolation). */
export const userSetupLoads = (ctx: Ctx, s: Rec): boolean => useGlobalSetup(ctx) || (originOf(s) === 'user' && !s.tainted)

const frontmatter = (text: string): Record<string, string> => {
  const m = /^---\n([\s\S]*?)\n---/.exec(text)
  return Object.fromEntries((m?.[1] ?? '').split('\n').flatMap((l) => { const i = l.indexOf(':'); return i > 0 ? [[l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]] : [] }))
}

export function setupOf(ctx: Ctx, s: Rec): CodeSetup & { userLoaded: boolean } {
  if (s.remote) throw new HttpError(409, 'This session runs on another computer; its Claude Code setup lives there')
  const files = settingsFiles(ctx, s)
  const hooks: CodeSetup['hooks'] = []
  const rules: CodeSetup['rules'] = []
  for (const scope of ['user', 'project', 'local'] as Scope[]) {
    const j = readJson(files[scope])
    const h = j.hooks && typeof j.hooks === 'object' ? (j.hooks as Record<string, { matcher?: string; hooks?: { type?: string; command?: string }[] }[]>) : {}
    for (const [event, list] of Object.entries(h)) for (const g of Array.isArray(list) ? list : []) for (const x of g.hooks ?? []) if (typeof x.command === 'string') hooks.push({ scope, event, ...(g.matcher ? { matcher: String(g.matcher) } : {}), command: x.command.slice(0, 500) })
    const p = j.permissions && typeof j.permissions === 'object' ? (j.permissions as Record<string, unknown>) : {}
    for (const kind of ['allow', 'ask', 'deny'] as const) for (const r of Array.isArray(p[kind]) ? (p[kind] as unknown[]) : []) if (typeof r === 'string') rules.push({ scope, kind, rule: r.slice(0, 300) })
  }
  const agents: CodeSetup['agents'] = []
  for (const [scope, d] of [['user', path.join(userRootOf(ctx, s), 'agents')], ['project', path.join(s.cwd, '.claude', 'agents')]] as const) {
    let names: string[] = []
    try { names = fs.readdirSync(d).filter((f) => f.endsWith('.md')).slice(0, 100) } catch { /* none */ }
    for (const f of names) { const fm = frontmatter((() => { try { return readPlain(path.join(d, f), 32_768).slice(0, 8192) } catch { return '' } })()); agents.push({ scope, name: fm.name || f.replace(/\.md$/, ''), path: path.join(d, f), ...(fm.description ? { description: fm.description.slice(0, 300) } : {}) }) }
  }
  const memory = memoryFiles(ctx, s).map((m) => { const st = fs.statSync(m.path, { throwIfNoEntry: false }); return { ...m, exists: !!st?.isFile(), ...(st?.isFile() ? { bytes: st.size } : {}), editable: true } })
  const status = readJson(files.user).statusLine as { command?: unknown } | undefined
  return { memory, hooks, rules, agents, ...(typeof status?.command === 'string' ? { statusLine: status.command.slice(0, 500) } : {}), userLoaded: userSetupLoads(ctx, s) }
}

const MEMORY_MAX = 200_000
export function readMemory(ctx: Ctx, s: Rec, file: string): string {
  const m = memoryFiles(ctx, s).find((x) => x.path === file)
  if (!m) throw new HttpError(400, 'Not one of this session\'s memory files')
  try { return readPlain(m.path, MEMORY_MAX * 4).slice(0, MEMORY_MAX) } catch { return '' }
}
/** Write a memory file (what /memory edits). The folder must already exist: a session's project or the owner's Claude config folder. */
export function writeMemory(ctx: Ctx, s: Rec, file: string, text: string): void {
  if (s.remote) throw new HttpError(409, 'This session runs on another computer')
  const m = memoryFiles(ctx, s).find((x) => x.path === file)
  if (!m) throw new HttpError(400, 'Not one of this session\'s memory files')
  if (Buffer.byteLength(text) > MEMORY_MAX) throw new HttpError(413, 'That memory file is over 200 KB')
  if (!fs.existsSync(path.dirname(m.path))) fs.mkdirSync(path.dirname(m.path), { recursive: true })
  const st = fs.lstatSync(m.path, { throwIfNoEntry: false })
  if (st && !st.isFile()) throw new HttpError(409, 'That memory file is not a plain file')
  const fd = openRegular(path.join(real(path.dirname(m.path)), path.basename(m.path)), fs.constants.O_WRONLY | fs.constants.O_CREAT, { mode: 0o644, hardLinks: true })
  try { fs.ftruncateSync(fd, 0); fs.writeFileSync(fd, text) } finally { fs.closeSync(fd) }
}

/** Test seam: how the status line command runs. */
export const statusEnv = { run: (cmd: string, input: string, cwd: string): Promise<string> => new Promise((ok) => { const p = execFile('/bin/sh', ['-c', cmd], { cwd, env: childEnv(), timeout: 3000, maxBuffer: 65_536 }, (_e, out) => ok(String(out ?? ''))); p.stdin?.end(input) }) }
// eslint-disable-next-line no-control-regex
const stripAnsi = (t: string): string => t.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')

/**
 * The owner's own Claude Code status line (`statusLine.command` in their user settings), run as Claude Code runs it: the session's JSON on stdin, its first lines shown.
 * Only for an untainted session the owner started on this computer, which loads that same setup; a Bot's session never runs the owner's commands.
 */
export async function refreshStatusLine(ctx: Ctx, s: Rec): Promise<void> {
  if (originOf(s) !== 'user' || s.tainted || s.remote || (s.engine && s.engine !== 'claude-code')) return
  const st = readJson(path.join(userRootOf(ctx, s), 'settings.json')).statusLine as { type?: unknown; command?: unknown } | undefined
  if (typeof st?.command !== 'string' || (st.type !== undefined && st.type !== 'command')) return
  const input = JSON.stringify({ hook_event_name: 'Status', session_id: s.sdkSessionId ?? s.id, cwd: s.cwd, model: { id: s.model ?? 'default', display_name: s.model ?? 'Default' }, workspace: { current_dir: s.cwd, project_dir: s.launchCwd ?? s.cwd }, version: s.caps?.version ?? '', output_style: { name: s.cc?.outputStyle ?? s.caps?.outputStyle ?? 'default' }, cost: { total_cost_usd: s.costUsd } })
  const out = stripAnsi(await statusEnv.run(st.command, input, s.cwd)).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 2).join(' · ').slice(0, 300)
  if (out && out !== s.statusLine) { s.statusLine = out; save(ctx, s) }
}
