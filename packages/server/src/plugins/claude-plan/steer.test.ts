import assert from 'node:assert/strict'
import { test } from 'node:test'
import { kvSet } from '../../db.js'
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
      t('wait2', async (i, c) => { ev.push('wait2:start'); const r = await waits(c, Number(i.ms ?? 3000)); ev.push(`wait2:${r}`); return r }, { write: true }),
      t('quick', async () => 'quick'),
    ],
  }
}

function steerRig(script: Record<string, unknown>) {
  const ev: string[] = []
  const r = rig(script)
  const m = makeCtx(r.client, undefined, [sp(ev)])
  m.ctx.settings.put({ model: 'claude-cli:claude-sonnet-5-5' }, 'owner')
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'sp'] })
  const send = (messageId: string, text: string, queue?: boolean, extra: { now?: boolean } = {}) => m.ctx.loop.sendPrompt({ agentId: main.id, messageId, text, ...(queue ? { queue } : {}), ...extra })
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
    assert.equal(r.steering('m2'), false, 'delivered, so no longer pending')
    const call = r.of('call')[0]!
    assert.match(call.text, /slow done/)
    assert.match(call.text, /actually use blue/, 'rode on the tool result')
    assert.equal(r.of('stdin').length, 1, 'no second turn written to the CLI')
    assert.equal(r.userTexts().filter((x) => x === 'actually use blue').length, 1)
  } finally { r.cleanup() }
})

test('(c) a steer during a parallel round of waiting tools: every one that honors steerSignal detaches', async () => {
  const r = steerRig({ turns: [[{ blocks: [U('t1', 'wait', { path: 'a' }), U('t2', 'wait2', { path: 'b' })] }, T('ok')]] })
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
  // Both tools are writes on one lock, so one runs when the steer lands and the other starts after it. Before the fix the later one had a fresh steerSignal and waited out its full 3s.
  const r = steerRig({ turns: [[{ blocks: [U('t1', 'wait', { path: 'f' }), U('t2', 'wait2', { path: 'f' })] }, T('ok')]] })
  try {
    await r.send('m1', 'start both')
    await waitFor(() => r.ev.some((e) => /:start$/.test(e)))
    assert.equal((await r.send('m2', 'change of plan')).mode, 'steered')
    const t0 = Date.now()
    await r.ctx.loop.idle(r.main.id)
    assert.deepEqual(r.ev.filter((e) => /detached|finished/.test(e)).sort(), ['wait2:detached', 'wait:detached'], r.ev.join(','))
    assert.ok(Date.now() - t0 < 2000)
  } finally { r.cleanup() }
})

test('(a) send now during a stuck model step: only that step is interrupted at once, the process lives, the message is the next user content, once', async () => {
  const r = steerRig({ turns: [[{ hold: 60_000, partial: 'working on it', blocks: [] }], [T('blue it is')]] })
  try {
    assert.equal((await r.send('m1', 'paint it')).mode, 'started')
    await waitFor(() => r.of('stdin').length === 1)
    await sleep(100)
    assert.equal((await r.send('m2', 'make it blue', false, { now: true })).mode, 'steered')
    assert.ok(!r.steering('m2'), 'send now is a normal bubble from the press, not a waiting one')
    await r.ctx.loop.idle(r.main.id)
    const ctl = r.of('control')
    assert.equal(ctl.length, 1)
    assert.equal(ctl[0]!.request.type, 'control_request')
    assert.deepEqual(ctl[0]!.request.request, { subtype: 'interrupt' })
    assert.equal(r.of('start').filter((e) => e.argv.includes('--input-format')).length, 1, 'same chat process: nothing was killed or respawned (one-shot reviews are separate)')
    assert.equal(r.of('sigint').length, 0)
    const stdin = r.of('stdin')
    assert.equal(stdin.length, 2)
    assert.match(JSON.stringify(stdin[1]!.content), /make it blue/)
    assert.doesNotMatch(JSON.stringify(stdin[1]!.content), /paint it/, 'a live session is not replayed')
    assert.ok(!r.steering('m2'))
    assert.equal(r.userTexts().filter((x) => x === 'make it blue').length, 1)
    assert.equal(r.ctx.loop.hasActiveRun(r.main.id), false, 'no turn left behind')
  } finally { r.cleanup() }
})

test('(a2) a plain steer never interrupts the step: it is read once the step ends', async () => {
  const r = steerRig({ turns: [[{ hold: 200, partial: 'x', blocks: [{ type: 'text', text: 'done' }] }], [T('again')]] })
  try {
    await r.send('m1', 'go')
    await waitFor(() => r.of('stdin').length === 1)
    assert.equal((await r.send('m2', 'also this')).mode, 'steered')
    await r.ctx.loop.idle(r.main.id)
    assert.equal(r.of('control').length, 0)
    assert.equal(r.steering('m2'), false)
    assert.equal(r.userTexts().filter((x) => x === 'also this').length, 1)
  } finally { r.cleanup() }
})

test('(a3) send now while the answer is written: half of it, or none yet, is not the answer; silence after a reaction is asked again', async () => {
  for (const partial of ['It went to', undefined]) {
    const react = { blocks: [U('r1', 'react', { emoji: '👍' })] }
    const r = steerRig({ turns: [[{ blocks: [U('t1', 'quick')] }, { hold: 60_000, ...(partial ? { partial } : {}), blocks: [] }], [react, T('NO_REPLY')], [T('It went to Bob, and he has to sign it.')]] })
    try {
      await r.send('m1', 'send it to Bob')
      await waitFor(() => r.of('call').length === 1)
      await sleep(150)
      await r.send('s1', 'thanks', false, { now: true })
      await r.ctx.loop.idle(r.main.id)
      const bodies = r.ctx.tx.page(r.main.id).map((e) => e.body)
      assert.equal(bodies.flatMap((b) => (b.kind === 'assistant_text' && b.text ? [b.text] : [])).at(-1), 'It went to Bob, and he has to sign it.')
      assert.ok(!bodies.some((b) => b.kind === 'user_message' && b.reactions?.length))
    } finally { r.cleanup() }
  }
})

test('(a4) send now in the middle of the silent word: none of it shows, the reaction does, and the new message is answered', async () => {
  const r = steerRig({ turns: [[{ blocks: [U('r1', 'react', { emoji: '👍' })] }, { hold: 60_000, partial: 'NO_RE', blocks: [] }], [T('Two are open.')]] })
  try {
    await r.send('m1', 'thanks')
    await waitFor(() => r.of('call').length === 1)
    await sleep(150)
    await r.send('s1', 'and how many are open?', false, { now: true })
    await r.ctx.loop.idle(r.main.id)
    const bodies = r.ctx.tx.page(r.main.id).map((e) => e.body)
    assert.deepEqual(bodies.flatMap((b) => (b.kind === 'assistant_text' ? [b.text] : [])), ['Two are open.'])
    assert.deepEqual(bodies.flatMap((b) => (b.kind === 'user_message' ? [(b.reactions ?? []).map((x) => x.emoji).join()] : [])), ['👍', ''])
    assert.equal(r.of('start').filter((e) => e.argv.includes('--input-format')).length, 1, 'the same chat process: what it wrote and what the history has for it count as one')
  } finally { r.cleanup() }
})

// ---- pending messages (requirement: nothing queued behind a turn is dropped)

const queuedRig = (script: Record<string, unknown>) => {
  const r = steerRig(script)
  return r
}
const stdinText = (r: { of(e: string): any[] }) => r.of('stdin').map((e) => JSON.stringify(e.content))

test('pending: Alt+Enter messages queued behind a CLI turn run after it, together as ONE turn with each ask kept apart', async () => {
  const r = queuedRig({ turns: [[{ blocks: [U('t1', 'slow', { ms: '300' })] }, T('first done')], [T('both done')]] })
  try {
    await r.send('m1', 'do the first thing')
    await waitFor(() => r.ev.includes('slow:start'))
    assert.equal((await r.send('m2', 'then check the logs', true)).mode, 'queued')
    await sleep(120) // further apart than the burst window
    assert.equal((await r.send('m3', 'and email Sam', true)).mode, 'queued')
    await r.ctx.loop.idle(r.main.id)
    const stdin = stdinText(r)
    assert.equal(stdin.length, 2, 'one follow-up turn for both messages')
    assert.match(stdin[1]!, /then check the logs/)
    assert.match(stdin[1]!, /and email Sam/)
    assert.match(stdin[1]!, /Message 1/)
    assert.match(stdin[1]!, /Message 2/)
  } finally { r.cleanup() }
})

test('pending: a steered message is never replayed as a turn', async () => {
  const r = queuedRig({ turns: [[{ blocks: [U('t1', 'slow', { ms: '300' })] }, T('done')], [T('replayed?')]] })
  try {
    await r.send('m1', 'go')
    await waitFor(() => r.ev.includes('slow:start'))
    assert.equal((await r.send('m2', 'use blue')).mode, 'steered')
    await r.ctx.loop.idle(r.main.id)
    await sleep(200)
    assert.equal(r.of('stdin').length, 1)
    assert.equal(r.userTexts().filter((x) => x === 'use blue').length, 1)
  } finally { r.cleanup() }
})

test('pending: the CLI dying mid-turn does not drop the queued message; it runs as the next turn', async () => {
  const r = queuedRig({ turns: [[{ blocks: [U('t1', 'slow', { ms: '300' })] }, { exit: true }], [T('picked up')]] })
  try {
    await r.send('m1', 'go')
    await waitFor(() => r.ev.includes('slow:start'))
    assert.equal((await r.send('m2', 'remember the milk', true)).mode, 'queued')
    await r.ctx.loop.idle(r.main.id)
    assert.ok(stdinText(r).some((x) => /remember the milk/.test(x)), `never reached the CLI: ${stdinText(r).join(' || ')}`)
  } finally { r.cleanup() }
})

test('pending: a steer the dead CLI never read is not lost either', async () => {
  const r = queuedRig({ turns: [[{ blocks: [U('t1', 'slow', { ms: '300' })] }, { exit: true }], [T('picked up')]] })
  try {
    await r.send('m1', 'go')
    await waitFor(() => r.ev.includes('slow:start'))
    assert.equal((await r.send('m2', 'also remember the milk')).mode, 'steered')
    await r.ctx.loop.idle(r.main.id)
    await sleep(100)
    const seen = stdinText(r).join(' || ') + JSON.stringify(r.of('call'))
    assert.match(seen, /also remember the milk/)
  } finally { r.cleanup() }
})

test('pending: Stop drops nothing from the transcript and starts nothing', async () => {
  const r = queuedRig({ turns: [[{ blocks: [U('t1', 'slow', { ms: '600' })] }, T('done')], [T('should not run')]] })
  try {
    await r.send('m1', 'go')
    await waitFor(() => r.ev.includes('slow:start'))
    await r.send('m2', 'queued one', true)
    r.ctx.loop.interrupt(r.main.id)
    await r.ctx.loop.idle(r.main.id)
    await sleep(200)
    assert.ok(r.ctx.tx.get('m2'), 'still in the transcript')
    assert.equal(r.of('stdin').length, 1)
    assert.equal(r.ctx.loop.hasActiveRun(r.main.id), false)
  } finally { r.cleanup() }
})

test('pending: a restart with owner messages still queued (one of them a steer) runs them as one turn, steer chips cleared', async () => {
  const r = steerRig({ turns: [[T('caught up')]] })
  try {
    const sid = r.ctx.agents.get(r.main.id)!.currentSessionId
    const at = Date.now() - 60_000
    const q = (messageId: string, text: string, i: number, steer?: boolean) => ({ messageId, text, initiator: 'user', at: at + i * 5000, sid, ...(steer ? { steer: true } : {}) })
    for (const [id, text] of [['p1', 'file the report'], ['p2', 'and call Dana']]) r.ctx.tx.add(r.main.id, sid, { kind: 'user_message', text, initiator: 'user' }, undefined, id)
    r.ctx.tx.update('p2', { steering: true })
    kvSet(r.ctx.db, `queue:${r.main.id}`, JSON.stringify([q('p1', 'file the report', 0), q('p2', 'and call Dana', 1, true)]))
    r.ctx.loop.resume()
    await r.ctx.loop.idle(r.main.id)
    const stdin = stdinText(r)
    assert.equal(stdin.length, 1)
    assert.match(stdin[0]!, /file the report/)
    assert.match(stdin[0]!, /and call Dana/)
    assert.equal(r.steering('p2'), false)
    assert.equal(JSON.parse(String((await import('../../db.js')).kvGet(r.ctx.db, `queue:${r.main.id}`) ?? '[]')).length, 0)
  } finally { r.cleanup() }
})

