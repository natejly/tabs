import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import type http from 'node:http'
import path from 'node:path'
import type { TestContext } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { decideAction, queueAction } from './exec.js'
import { ensureHome } from './home.js'
import botcomputer from './index.js'
import { resetSandboxProbe } from './procs.js'
import { saveSettings, settingsOf } from './state.js'
import { botComputerTools } from './tools.js'

// Shared by the approved*.test.ts files.
resetSandboxProbe(false)
export const git = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@x.test', '-c', 'init.defaultBranch=main', ...a], { cwd, env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString()

export function setup(t: TestContext) {
  const m = makeCtx(new FakeClaude([]), undefined, [botcomputer]), ownHome = process.env.HOME
  t.after(() => { process.env.HOME = ownHome; m.cleanup() })
  const bot = m.ctx.agents.create({ name: 'Rowan', kind: 'bot' } as never), home = ensureHome(m.ctx, bot.id, 'Rowan')
  saveSettings(m.ctx, { ...settingsOf(m.ctx, bot.id), autonomy: 'workspace' })
  const owner = path.join(m.root, 'owner'), ran = path.join(m.root, 'ran.txt')
  fs.mkdirSync(owner); process.env.HOME = owner
  /** A program that notes its name, and what it says when git asks it something. */
  const program = (name: string, says = ''): string => { const f = path.join(m.root, name); fs.writeFileSync(f, `#!/bin/sh\necho ${name} >> '${ran}'\n${says}\n`, { mode: 0o755 }); return f }
  const app = path.join(home, 'repos', 'app')
  fs.mkdirSync(app); git(app, 'init', '-q'); git(app, 'commit', '-q', '--allow-empty', '-m', 'first')
  const approve = async (command: string, cwd = app) => decideAction(m.ctx, queueAction(m.ctx, { agentId: bot.id, kind: 'shell', command, cwd, risk: 'credentials' as never, why: 'w', title: 't', tainted: false }).id, 'approve')
  const call = (name: string, input: Record<string, unknown>): Promise<string> => botComputerTools.find((x) => x.name === name)!.run(input, { ctx: m.ctx, t: { agent: m.ctx.agents.get(bot.id)! }, signal: new AbortController().signal, turn: { tainted: false }, source: 'routine' } as unknown as ToolCtx)
  return { ...m, bot, home, app, owner, program, approve, call, ran: () => { const s = fs.existsSync(ran) ? fs.readFileSync(ran, 'utf8').trim().split('\n') : []; fs.rmSync(ran, { force: true }); return s } }
}
/** Is a request git's? A Tabs that is open on this computer looks for local servers, and asks this one too. */
export const byGit = (q: http.IncomingMessage): boolean => /^git\//.test(q.headers['user-agent'] ?? '')
export const hook = (repo: string, name: string, program: string): void => { const d = path.join(repo, fs.existsSync(path.join(repo, '.git')) ? '.git/hooks' : 'hooks'); fs.mkdirSync(d, { recursive: true }); fs.copyFileSync(program, path.join(d, name)); fs.chmodSync(path.join(d, name), 0o755) }

export type Setup = ReturnType<typeof setup>
export const identity = (s: Setup): void => { for (const [k, v] of [['user.name', 'Owner'], ['user.email', 'o@x.test']]) git(s.owner, 'config', '--file', path.join(s.owner, '.gitconfig'), k!, v!) }
/** A repository in `dir` with one commit. */
export function repo(dir: string, text = 'one'): string { fs.mkdirSync(dir, { recursive: true }); git(dir, 'init', '-q'); fs.writeFileSync(path.join(dir, 'a.txt'), text); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'one'); return dir }
/** Makes the repository in `dir` name a program that git runs when it looks at a changed file there. */
export function filtered(s: Setup, dir: string, name = 'filter'): void { git(dir, 'config', 'filter.x.clean', s.program(name, 'cat')); fs.writeFileSync(path.join(dir, '.gitattributes'), '* filter=x\n'); fs.writeFileSync(path.join(dir, 'a.txt'), 'two') }
export const LOOKS = ['git status --porcelain', 'git diff', 'git add -A && git commit -qm next && git status']

/** `mine`: a clone, on the branch `topic`, of a repository that the owner allowed. `up`: a repository of the Bot's own whose hook notes that it ran. */
export async function clones(t: TestContext) {
  const s = setup(t), up = path.join(s.home, 'work/up.git'), allowed = repo(path.join(s.root, 'allowed')), mine = path.join(s.home, 'repos/mine')
  identity(s); fs.mkdirSync(up); git(up, 'init', '-q', '--bare'); hook(up, 'pre-receive', s.program('receive'))
  saveSettings(s.ctx, { ...settingsOf(s.ctx, s.bot.id), cloneSources: [allowed] })
  await s.call('ws_clone', { source: allowed, name: 'mine' }); git(mine, 'checkout', '-qb', 'topic')
  fs.mkdirSync(path.join(mine, 'docs')); fs.writeFileSync(path.join(mine, 'docs/a.md'), 'x'); git(mine, 'add', '-A'); git(mine, 'commit', '-qm', 'docs')
  return { ...s, up, allowed, mine }
}
export const ownerSet = (s: Setup, k: string, v: string): string => git(s.owner, 'config', '--file', path.join(s.owner, '.gitconfig'), k, v)
/** The approved command does not run at all, and says why. */
export async function stopped(s: Setup, command: string, cwd: string, why: RegExp): Promise<void> {
  const r = await s.approve(command, cwd); assert.equal(r.status, 'failed', `${command}: ${r.result}`); assert.match(r.result ?? '', why, command); assert.match(r.result ?? '', /so nothing was run/); assert.deepEqual(s.ran(), [], command)
}
