import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { recover } from '../ctx.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { blockDelegatedCli } from '../plugins/coding/gate.js'
import { codingJobs, startCoding, type CodingDeps } from '../plugins/coding/run.js'
import { grantCoding } from '../plugins/coding/skill.js'
import { hostTools } from '../plugins/mac/tools.js'
import type { ToolCtx } from '../tools/types.js'

test('coding request: ack, headless worktree, supervisor row, git report', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const main = ctx.agents.ensureMain()
  let argv: string[] = []
  let cwd = ''
  let resolveExit: (n: number) => void = () => {}
  const exited = new Promise<number>((r) => { resolveExit = r })
  const deps: CodingDeps = {
    mem: () => 50,
    worktree: () => '/tmp/wt-fix',
    git: (_c, args) => (args[0] === 'log' ? 'abc1234 fix login' : '## wt-fix'),
    spawn: (a, dir) => {
      argv = a
      cwd = dir
      return { pid: 42, exited, stop() {} }
    },
  }
  const { ack, job } = startCoding(ctx, { agentId: main.id, repo: '/repo', brief: 'Fix the login bug', slug: 'fix' }, deps)
  assert.match(ack, /^Starting a headless cursor run in \/tmp\/wt-fix\./)
  assert.ok(argv.includes('-p') && argv[0] === 'cursor-agent')
  assert.equal(argv.some((a) => /tmux/.test(a)), false)
  assert.equal(cwd, '/tmp/wt-fix')
  const row = codingJobs(ctx).get(job.id)!
  assert.equal(row.pid, 42)
  assert.equal(row.log, '/tmp/wt-fix/.boathouse-coding.log')
  assert.equal(row.worktree, '/tmp/wt-fix')
  assert.equal(row.agentId, main.id)
  resolveExit(0)
  await new Promise((r) => setImmediate(r))
  const done = codingJobs(ctx).get(job.id)!
  assert.match(done.report ?? '', /abc1234 fix login/)
  assert.match(done.report ?? '', /## wt-fix/)
  const hit = ctx.tx.searchText('abc1234', 4)
  assert.ok(hit.some((e) => e.body.kind === 'assistant_text' && e.body.text.includes('git status')))
  cleanup()
})

test('coding runs wait at 30% free and pause the newest under 15%', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const main = ctx.agents.ensureMain()
  let stopped = ''
  const hold: CodingDeps = {
    mem: () => 50,
    worktree: (_r, slug) => `/tmp/${slug}`,
    git: () => 'x',
    spawn: () => ({ pid: 7, exited: new Promise(() => {}), stop(sig) { stopped = sig } }),
  }
  const first = startCoding(ctx, { agentId: main.id, repo: '/repo', brief: 'one', slug: 'one' }, hold)
  assert.throws(() => startCoding(ctx, { agentId: main.id, repo: '/repo', brief: 'two', slug: 'two' }, { ...hold, mem: () => 20 }), /30%/)
  assert.throws(() => startCoding(ctx, { agentId: main.id, repo: '/repo', brief: 'three', slug: 'three' }, { ...hold, mem: () => 10 }), /Paused/)
  assert.equal(codingJobs(ctx).get(first.job.id)!.status, 'paused')
  assert.equal(stopped, 'SIGSTOP')
  cleanup()
})

test('shell and tmux refuse cursor-agent and claude when the coding skill is on', async () => {
  assert.doesNotThrow(() => blockDelegatedCli('echo hi', true))
  assert.throws(() => blockDelegatedCli('cursor-agent -p hi', true), /coding_run/)
  assert.doesNotThrow(() => blockDelegatedCli('cursor-agent -p hi', false))
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const agent = { ...ctx.agents.ensureMain(), skills: ['coding'] }
  const c = { ctx, t: { agent }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} } as unknown as ToolCtx
  const tool = (n: string) => hostTools.find((t) => t.name === n)!
  await assert.rejects(tool('host_shell').run({ command: 'claude -p hi' }, c), /coding_run/)
  await assert.rejects(tool('host_session_start').run({ name: 's', command: 'cursor-agent' }, c), /coding_run/)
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
