// `TurnState.read` and `round`: a tool learns which of the owner's messages its turn has read, and only those, and which of the turn's replies a call came in.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { kvSet } from './db.js'
import type { PluginManifest } from './plugins/types.js'
import type { ToolDef } from './tools/types.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'

/** A Bot with a tool that notes what its turn had read when it was called. */
function rig(script: ConstructorParameters<typeof FakeClaude>[0]) {
  const got: string[][] = []
  const rounds: (number | undefined)[] = []
  const tool: ToolDef = { name: 'zz_read', description: 'reads', properties: {}, required: [], summary: () => 'zz', async run(_i, c) { got.push([...c.turn.read ?? ['none']]); rounds.push(c.turn.round); return `read ${got.length}` } }
  const plugin: PluginManifest = { id: 'zzread', name: 'ZZ', icon: 'x', version: '1', description: 'zz', hot: ['zz_read'], outbound: [], defaultEnabled: false, tools: [tool] }
  const claude = new FakeClaude(script)
  const m = makeCtx(claude, undefined, [plugin])
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', plugin.id] })
  const send = (messageId: string, o: object = {}) => void m.ctx.loop.sendPrompt({ agentId: main.id, messageId, text: messageId, ...o })
  return { ...m, main, claude, got, rounds, send, idle: () => m.ctx.loop.idle(main.id) }
}
let n = 0
const READ = () => [toolUse(`r${n++}`, 'zz_read', {})]

test('a turn has read the message it answers, those that waited with it, and each one sent into it; what still waits is not on the list', async () => {
  const s = rig([
    () => { s.send('into'); s.send('later', { queue: true }); s.send('last', { queue: true }); return READ() }, // `into` is read after this round
    () => { s.send('thumb', { hidden: true, initiator: 'user' }); return READ() }, READ, [text('ok')],
    READ, [text('ok')], // the two that waited
  ])
  try {
    s.send('first')
    await s.idle()
    assert.deepEqual(s.got, [['first'], ['first', 'into'], ['first', 'into', 'thumb'], ['later', 'last']])
    assert.equal(s.ctx.tx.get('thumb'), undefined)
  } finally { s.cleanup() }
})

test('calls of one reply have the same round, later ones a higher one, and the next turn starts over', async () => {
  const s = rig([[...READ(), ...READ()], READ(), [text('ok')], READ(), [text('ok')]])
  try {
    s.send('first')
    await s.idle()
    s.send('second')
    await s.idle()
    assert.deepEqual(s.rounds, [0, 0, 1, 0])
  } finally { s.cleanup() }
})

test('Send now is read before a message that was sent earlier and still waits', async () => {
  const s = rig([() => { s.send('steer'); s.send('now', { now: true }); return READ() }, READ, READ, [text('ok')]])
  try {
    s.send('first')
    await s.idle()
    assert.deepEqual(s.got, [['first', 'now'], ['first', 'now', 'steer']]) // the first call was skipped for the message that cut it
  } finally { s.cleanup() }
})

test('a side turn has read its own message only, and the turn beside it never read that one', async () => {
  const s = rig([])
  const seen: Record<string, string[]> = {}
  let done = (): void => {}
  const side = new Promise<void>((r) => { done = r })
  const steps = { main: 0, side: 0 }
  s.claude.stream = async (req) => {
    const who = JSON.stringify(req.messages).includes('<parallel>') ? 'side' : 'main'
    if (steps[who]) seen[who] = s.got.at(-1)!
    if (steps[who]++) { if (who === 'side') done(); return { content: [text('ok')], stop_reason: 'end_turn' } as never }
    if (who === 'main') { s.send('beside', { parallel: true }); await side }
    return { content: READ(), stop_reason: 'tool_use' } as never
  }
  try {
    s.send('first')
    await s.idle()
    assert.deepEqual(seen, { side: ['beside'], main: ['first'] })
  } finally { s.cleanup() }
})

test('a turn the owner resumed after a restart has read only what they send into it, and a turn they did not start nothing', async () => {
  const s = rig([() => { s.send('into'); return READ() }, READ, [text('ok')], READ, [text('ok')]])
  try {
    s.ctx.msgs.append(s.main.currentSessionId, { role: 'user', content: [{ type: 'text', text: 'before the restart' }] })
    kvSet(s.ctx.db, `inflight:${s.main.id}`, JSON.stringify({ session: s.main.currentSessionId, source: 'user' }))
    assert.equal(s.ctx.loop.resumeHeld(s.main.id, 'owner'), true)
    await s.idle()
    s.send('wake', { initiator: 'task' })
    await s.idle()
    assert.deepEqual(s.got, [[], ['into'], []])
  } finally { s.cleanup() }
})
