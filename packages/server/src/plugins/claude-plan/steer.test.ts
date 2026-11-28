import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeCtx, waitFor } from '../../testutil.js'
import { S, type ToolDef } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'
import { rig, T, U } from './rig.js'

// Owner messages sent while a CLI-backed (claude-cli:) turn runs. Real runs: Tabs owns the agent loop, the CLI only parks MCP calls.

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** `slow` ignores steerSignal; `wait` honors it like task/ask_bot do (detaches); both are writes on one lock so a round runs them one after the other. */
function sp(ev: string[]): PluginManifest {
  const t = (name: string, run: ToolDef['run'], extra: Partial<ToolDef> = {}): ToolDef => ({ name, description: name, properties: { path: S('p'), ms: S('ms') }, required: [], summary: () => name, run, ...extra })
  const waits = (c: Parameters<ToolDef['run']>[1], ms: number): Promise<string> => new Promise((res) => {
    const tm = setTimeout(() => res('finished'), ms)
    const hit = () => { clearTimeout(tm); res('detached') }
    if (c.steerSignal?.aborted) hit(); else c.steerSignal?.addEventListener('abort', hit, { once: true })
  })
  return {
    id: 'sp', name: 'SP', icon: 'x', version: '1', description: '', hot: ['slow', 'wait', 'wait2', 'quick'], outbound: [], defaultEnabled: false,
    tools: [
      t('slow', async (i) => { ev.push('slow:start'); await sleep(Number(i.ms ?? 300)); ev.push('slow:end'); return 'slow done' }, { write: true }),
      t('wait', async (i, c) => { ev.push('wait:start'); const r = await waits(c, Number(i.ms ?? 3000)); ev.push(`wait:${r}`); return r }, { write: true }),
      t('wait2', async (i, c) => { ev.push('wait2:start'); const r = await waits(c, Number(i.ms ?? 3000)); ev.push(`wait2:${r}`); return r }),
      t('quick', async () => 'quick'),
    ],
  }
}

function steerRig(script: Record<string, unknown>) {
  const ev: string[] = []
  const r = rig(script)
  const m = makeCtx(r.client, undefined, [sp(ev)])
  m.ctx.settings.put({ model: 'claude-cli:claude-sonnet-5-5' })
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'sp'] })
  m.ctx.loop.batchMs = 20
  m.ctx.loop.triage = async (i) => ({ verdict: 'steer', target: i.live.at(-1)!.messageId })
  const send = (messageId: string, text: string, queue?: boolean) => m.ctx.loop.sendPrompt({ agentId: main.id, messageId, text, ...(queue ? { queue } : {}) })
  const steering = (id: string) => (m.ctx.tx.get(id)?.body as { steering?: boolean } | undefined)?.steering
  const userTexts = () => m.ctx.msgs.load(m.ctx.agents.get(main.id)!.currentSessionId).filter((x) => x.role === 'user').flatMap((x) => (typeof x.content === 'string' ? [x.content] : x.content.flatMap((b) => (b.type === 'text' ? [b.text] : []))))
  return { ...r, ...m, main, ev, send, steering, userTexts, cleanup: () => { r.cleanup(); m.cleanup() } }
}

test('(b) a steer during a long tool that ignores steerSignal: marked steered, reaches the CLI on the tool result, once, no second turn', async () => {
  const r = steerRig({ turns: [[{ blocks: [U('t1', 'slow', { ms: '400' })] }, T('adjusted')]] })
  try {
    const a = await r.send('m1', 'start the job')
    assert.equal(a.mode, 'started')
    await waitFor(() => r.ev.includes('slow:start'))
    const b = await r.send('m2', 'actually use blue')
    assert.equal(b.mode, 'steered')
    assert.equal(r.steering('m2'), true)
    await r.ctx.loop.idle(r.main.id)
    assert.equal(r.steering('m2'), false, 'delivered, so the chip is gone')
    const call = r.of('call')[0]!
    assert.match(call.text, /slow done/)
    assert.match(call.text, /actually use blue/, 'rode on the tool result')
    assert.equal(r.of('stdin').length, 1, 'no second turn written to the CLI')
    assert.equal(r.userTexts().filter((x) => x === 'actually use blue').length, 1)
  } finally { r.cleanup() }
})

test('(c) a steer during a parallel round of waiting tools: every one that honors steerSignal detaches', async () => {
  const r = steerRig({ turns: [[{ blocks: [U('t1', 'wait'), U('t2', 'wait2')] }, T('ok')]] })
  try {
    await r.send('m1', 'start both')
    await waitFor(() => r.ev.includes('wait:start') && r.ev.includes('wait2:start'))
    assert.equal((await r.send('m2', 'stop waiting')).mode, 'steered')
    await waitFor(() => r.ev.includes('wait:detached') && r.ev.includes('wait2:detached'), 2000)
    await r.ctx.loop.idle(r.main.id)
    assert.match(r.of('call').map((c) => c.text).join('|'), /stop waiting/)
  } finally { r.cleanup() }
})

test('(c2) a call that only starts after the steer landed (queued behind a lock) still detaches at once', async () => {
  // Both tools are writes on one lock: `slow` holds it, `wait` starts after the steer. Before the fix its steerSignal was fresh and it waited out its full 3s.
  const r = steerRig({ turns: [[{ blocks: [U('t1', 'slow', { ms: '300', path: 'f' }), U('t2', 'wait', { path: 'f' })] }, T('ok')]] })
  try {
    r.ctx.loop.toolDeadlineMs = 10_000
    await r.send('m1', 'start both')
    await waitFor(() => r.ev.includes('slow:start'))
    assert.equal((await r.send('m2', 'change of plan')).mode, 'steered')
    const t0 = Date.now()
    await r.ctx.loop.idle(r.main.id)
    console.log('EV', r.ev.join(','))
    assert.ok(r.ev.includes('wait:detached'), `wait ran to its end instead of detaching: ${r.ev.join(',')}`)
    assert.ok(Date.now() - t0 < 2000)
  } finally { r.cleanup() }
})
