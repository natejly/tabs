import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Ctx } from '../../ctx.js'
import type { Rec } from '../claude-code/store.js'
import { Chan } from '../opencode/query.js'
import { acpQuery, deps, TEST_HOME } from './query.js'

// Opt in: BOATHOUSE_LIVE_ACP=1. The real `opencode acp` through our engine in an isolated HOME/XDG (never ~/.config/opencode), in a temp git repo, signed out:
// initialize + session/new answer without an account. No prompt is sent, so no model is called. Override the binary with BOATHOUSE_ACP_REAL.
const live = process.env.BOATHOUSE_LIVE_ACP ? {} : { skip: 'set BOATHOUSE_LIVE_ACP=1' }
const BIN = process.env.BOATHOUSE_ACP_REAL ?? ['/opt/homebrew/bin/opencode', '/usr/local/bin/opencode'].find((p) => fs.existsSync(p))

test('real `opencode acp`: initialize and session/new through the ACP engine, no login, no model call', { ...live, ...(BIN ? {} : { skip: 'opencode is not installed' }) }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-live-'))
  const repo = path.join(home, 'repo')
  fs.mkdirSync(repo)
  execFileSync('git', ['-C', repo, 'init', '-q'])
  const saved = process.env[TEST_HOME], savedResolve = deps.resolve
  process.env[TEST_HOME] = home
  deps.resolve = () => ({ label: 'OpenCode', command: BIN!, args: ['acp'] })
  const pids: number[] = []
  const rec = { cwd: repo, source: 'user', agentId: 'a' } as unknown as Rec
  const input = new Chan<SDKUserMessage>()
  const q = acpQuery({} as Ctx, rec, { prompt: { [Symbol.asyncIterator]: () => ({ next: () => input.next() }) } as AsyncIterable<SDKUserMessage>, options: { cwd: repo, canUseTool: (async () => ({ behavior: 'deny', message: 'live probe never allows' })) as never, stderr: () => undefined } as Options })
  try {
    const first = (await Promise.race([q.next(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('no init within 30s')), 30_000).unref())])).value as SDKMessage & { subtype?: string; session_id?: string }
    assert.equal(first.type, 'system')
    assert.equal(first.subtype, 'init')
    assert.match(String(first.session_id), /^ses_/)
    if (rec.pid) pids.push(rec.pid)
    assert.ok(rec.pid, 'the agent pid is recorded for boot recovery')
  } finally {
    q.close()
    deps.resolve = savedResolve
    if (saved === undefined) delete process.env[TEST_HOME]; else process.env[TEST_HOME] = saved
    await new Promise((r) => setTimeout(r, 300))
    for (const p of pids) assert.throws(() => process.kill(p, 0), 'the agent is gone after close')
    fs.rmSync(home, { recursive: true, force: true })
  }
})
