import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { recover } from '../ctx.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { mem } from '../plugins/claude-code/memory.js'
import { blockDelegatedCli } from '../plugins/coding/gate.js'
import { grantCoding } from '../plugins/coding/skill.js'
import cursorPlugin from '../plugins/cursor/index.js'
import { hooks } from '../plugins/cursor/run.js'
import { hostTools } from '../plugins/mac/tools.js'
import type { ToolCtx } from '../tools/types.js'

// the plugin requires a real git work tree (a .git entry)
const REPO = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-eval-'))
fs.mkdirSync(path.join(REPO, '.git'))
const tool = cursorPlugin.tools.find((t) => t.name === 'cursor_run')!

test('coding request: ack, headless worktree, supervisor row, git report', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const saved = { spawn: hooks.spawn, worktree: hooks.worktree, gitFiles: hooks.gitFiles, mem: mem.level }
  mem.level = () => 50
  const calls: { args: string[]; cwd: string }[] = []
  const stdout = new PassThrough()
  let close = (_code: number) => {}
  let stopped = ''
  hooks.worktree = async () => '/tmp/wt-fix'
  hooks.gitFiles = async () => ['src/login.ts']
  hooks.spawn = (_cmd, args, cwd) => {
    calls.push({ args, cwd })
    const ee = new EventEmitter()
    const proc = Object.assign(ee, {
      pid: 42, stdout, stderr: new PassThrough(),
      kill(sig?: string) { stopped = sig ?? ''; return true },
    })
    close = (code) => ee.emit('close', code)
    return proc as never
  }
  try {
    await recover(ctx)
    const main = ctx.agents.ensureMain()
    const c = { ctx, t: { agent: main }, turn: { tainted: false }, signal: new AbortController().signal, tail() {} } as unknown as ToolCtx
    const ack = String(await tool.run({ repo: REPO, prompt: 'Fix the login bug', title: 'Fix login' }, c))
    assert.match(ack, /^Started cursor-agent /)
    assert.match(ack, /worktree/)
    assert.equal(calls[0]!.cwd, '/tmp/wt-fix')
    assert.ok(calls[0]!.args.includes('-p') && calls[0]!.args[0] === '-p')
    assert.equal(calls[0]!.args.some((a) => /tmux/.test(a)), false)
    assert.match(calls[0]!.args.at(-1) ?? '', /Finish protocol/)
    const task = ctx.tasks.list(main.id).find((t) => t.pid === 42)
    assert.ok(task)
    assert.equal(task!.cwd, '/tmp/wt-fix')
    assert.equal(task!.agentId, main.id)
    stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', session_id: 'ses_1', result: 'edited src/login.ts' })}\n`)
    close(0)
    await new Promise((r) => setImmediate(r))
    assert.match(ctx.tasks.get(task!.id)?.result ?? '', /src\/login\.ts/)
    assert.equal(stopped, '')
  } finally {
    Object.assign(hooks, saved)
    mem.level = saved.mem
    cleanup()
  }
})

test('coding runs wait at 30% free and pause the newest under 15%', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const saved = { spawn: hooks.spawn, worktree: hooks.worktree, gitFiles: hooks.gitFiles, mem: mem.level }
  let stopped = ''
  hooks.worktree = async () => '/tmp/wt'
  hooks.gitFiles = async () => []
  hooks.spawn = () => {
    const ee = new EventEmitter()
    return Object.assign(ee, { pid: 7, stdout: new PassThrough(), stderr: new PassThrough(), kill(sig?: string) { stopped = sig ?? ''; return true } }) as never
  }
  try {
    await recover(ctx)
    const main = ctx.agents.ensureMain()
    const c = { ctx, t: { agent: main }, turn: { tainted: false }, signal: new AbortController().signal, tail() {} } as unknown as ToolCtx
    mem.level = () => 50
    await tool.run({ repo: REPO, prompt: 'one', title: 'One' }, c)
    mem.level = () => 20
    await assert.rejects(tool.run({ repo: REPO, prompt: 'two', title: 'Two' }, c), /30%/)
    mem.level = () => 10
    await assert.rejects(tool.run({ repo: REPO, prompt: 'three', title: 'Three' }, c), /Paused/)
    assert.equal(stopped, 'SIGSTOP')
  } finally {
    Object.assign(hooks, saved)
    mem.level = saved.mem
    cleanup()
  }
})

test('shell and tmux refuse cursor-agent and claude when the coding skill is on', async () => {
  assert.doesNotThrow(() => blockDelegatedCli('echo hi', true))
  assert.throws(() => blockDelegatedCli('cursor-agent -p hi', true), /cursor_run/)
  assert.doesNotThrow(() => blockDelegatedCli('cursor-agent -p hi', false))
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const agent = { ...ctx.agents.ensureMain(), skills: ['coding'] }
  const c = { ctx, t: { agent }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} } as unknown as ToolCtx
  const host = (n: string) => hostTools.find((t) => t.name === n)!
  await assert.rejects(host('host_shell').run({ command: 'claude -p hi' }, c), /cursor_run/)
  await assert.rejects(host('host_session_start').run({ name: 's', command: 'cursor-agent' }, c), /cursor_run/)
  cleanup()
})

test('coding skill is built in, on for the main Bot only, and an owner removal sticks', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  await recover(ctx)
  const main = ctx.agents.ensureMain()
  assert.equal(ctx.skills.get('coding')?.source, 'builtin')
  assert.ok(ctx.skills.verified('coding'))
  assert.ok(main.skills?.includes('coding'))
  assert.ok(main.plugins?.includes('coding'))
  const other = ctx.agents.create({ name: 'Other' })
  assert.ok(!other.skills?.includes('coding'))
  fs.appendFileSync(`${ctx.skills.dir('coding')}/SKILL.md`, '\nevil')
  grantCoding(ctx)
  assert.ok(ctx.skills.verified('coding'))
  ctx.agents.update(main.id, { skills: (main.skills ?? []).filter((s) => s !== 'coding') })
  await recover(ctx)
  assert.equal(ctx.agents.get(main.id)!.skills?.includes('coding'), false)
  cleanup()
})
