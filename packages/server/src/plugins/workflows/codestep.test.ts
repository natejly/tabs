import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-cfg-')) // never the owner's own settings
import { FakeClaude, makeCtx } from '../../testutil.js'
import { done, Gate, init, installFake, say } from '../claude-code/fakesdk.js'
import { mem } from '../claude-code/memory.js'
import { ownerEnv } from '../claude-code/ownerstart.js'
import { timing } from '../claude-code/runner.js'
import { DEFAULT_CONFIG, saveConfig, sessions } from '../claude-code/store.js'
import { codeTuning } from './codestep.js'
import { skipOn } from '../claude-code/startmode.js'
import { makeHost } from './agent.js'

test('a coding step refuses Full access and read-only, and an unknown project', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const run = { id: 'r', workflow: 'w' } as never
  const go = (spec: object) => makeHost(ctx).runAgent(run, 's', { brief: 'x', ...spec } as never, undefined, new AbortController().signal, () => {})
  try {
    await assert.rejects(go({ repo: 'p', mode: 'full_access' }), /ask or auto_accept_edits/)
    await assert.rejects(go({ repo: 'p', mode: 'read_only' }), /ask or auto_accept_edits/)
    await assert.rejects(go({ engine: 'codex' }), /need "repo"/)
    await assert.rejects(go({ repo: 'nope' }), /no approved project/)
    const bot = ctx.agents.ensureMain()
    ctx.agents.update(bot.id, { skipPermissions: true })
    assert.equal(skipOn(ctx, { agentId: bot.id } as never), true)
    assert.equal(skipOn(ctx, { agentId: bot.id, noSkip: true } as never), false) // the Bot's Skip never covers a step
  } finally { cleanup() }
})

test('a coding step starts its own session in a worktree and returns the typed answer', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cs-repo-')))
  const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo })
  g('init', '-q', '-b', 'main'); g('commit', '-q', '--allow-empty', '-m', 'init')
  saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }] })
  installFake([[init(), say('All good.\n```json\n{"count": 3}\n```'), done(), { wait: new Gate().promise }]])
  const was = { seal: timing.sealMs, level: mem.level, fake: ownerEnv.fake, ...codeTuning }
  timing.sealMs = -1; mem.level = () => 50; ownerEnv.fake = true; codeTuning.pollMs = 20; codeTuning.quietMs = 60
  try {
    let thread = ''
    const r = await makeHost(ctx).runAgent({ id: 'r', workflow: 'w' } as never, 's', { brief: 'count', repo: 'Repo', returns: { count: 'number' } }, undefined, new AbortController().signal, (t) => (thread = t))
    assert.deepEqual(r.values, { count: 3 })
    assert.equal(r.summary, 'All good.')
    const s = sessions(ctx).get(thread.slice(3))!
    assert.equal(s.startMode, 'ask') // never the owner's default mode
    assert.equal(s.noSkip, true)
    assert.notEqual(s.cwd, repo)
  } finally {
    timing.sealMs = was.seal; mem.level = was.level; ownerEnv.fake = was.fake; codeTuning.pollMs = was.pollMs; codeTuning.quietMs = was.quietMs
    cleanup()
  }
})
