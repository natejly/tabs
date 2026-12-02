// A stopped run that is detached (L10) and a message for another thread: neither may touch a chat that is not its own.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('a detached run that returns late adds nothing to the chat its successor owns', async () => {
  let entered = false
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const plugin: PluginManifest = {
    id: 'zzs', name: 'ZZS', icon: 'x', version: '1', description: 'zz', hot: [], outbound: [], defaultEnabled: false,
    tools: [{ name: 'zz_slow', description: 'slow prepare', properties: {}, required: [], readOnly: true, async prepare(i) { entered = true; await gate; return i }, summary: () => 'slow', run: async () => 'ok' }], // prepare ignores the abort
  }
  const claude = new FakeClaude([[toolUse('t1', 'zz_slow', {})], [text('hello again')], [text('third')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [plugin])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', plugin.id] })
    ctx.loop.unwindMs = 150
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'a', text: 'run it' })
    await waitFor(() => entered)
    ctx.loop.interrupt(main.id)
    assert.equal((await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'b', text: 'are you there?' })).mode, 'started')
    await ctx.loop.idle(main.id)
    const sid = ctx.agents.get(main.id)!.currentSessionId
    const before = ctx.msgs.load(sid).length
    release() // the stuck step of the old run returns only now
    await sleep(200)
    const after = ctx.msgs.load(sid)
    assert.equal(after.length, before, 'no message from the detached run')
    const answers = after.flatMap((m) => (Array.isArray(m.content) ? m.content.filter((b) => (b as { type: string; tool_use_id?: string }).type === 'tool_result' && (b as { tool_use_id?: string }).tool_use_id === 't1') : []))
    assert.equal(answers.length, 1, 't1 is answered once (by the repair), not again by the old run')
  } finally { cleanup() }
})

test('an owner message for another thread does not preempt the main chat turn or carry it into that thread', async () => {
  const plugin: PluginManifest = { id: 'zzt', name: 'ZZT', icon: 'x', version: '1', description: 'zz', hot: [], outbound: [], defaultEnabled: false, tools: [], ownsSession: (_c, sid) => sid === 'thr1' }
  const claude = new FakeClaude([[text('unused')], [text('thread answer')]])
  const orig = claude.stream.bind(claude)
  let started = false
  claude.stream = async (req, h) => { // the first call (the routine) runs until it is aborted, like a real stream
    if (claude.calls.length) return orig(req, h)
    claude.calls.push(req); started = true
    return new Promise<never>((_, rej) => { const s = (req as { signal: AbortSignal }).signal; if (s.aborted) rej(new Error('aborted')); s.addEventListener('abort', () => rej(new Error('aborted'))) })
  }
  const { ctx, cleanup } = makeCtx(claude, undefined, [plugin])
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'r', text: 'ROUTINE-PAYLOAD', initiator: 'routine', wrapAs: 'routine' })
    await waitFor(() => started)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'u', text: 'thread question', sessionId: 'thr1' })
    await waitFor(() => JSON.stringify(ctx.msgs.load('thr1')).includes('thread answer'))
    assert.equal(ctx.audit.list().filter((e) => e.kind === 'preempted').length, 0, 'the routine in the main chat keeps running')
    assert.equal(JSON.stringify(ctx.msgs.load('thr1')).includes('ROUTINE-PAYLOAD'), false, 'the routine is not re-run in the thread')
    ctx.loop.interrupt(main.id)
    await ctx.loop.idle(main.id)
  } finally { cleanup() }
})
