import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BoxResponse } from '@grokbot/protocol'
import { createApp } from '../../http.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import { boxName, createDockerBox } from './docker.js'
import computer from './index.js'

const auth = { authorization: 'Bearer tok' }
const call = (ctx: ReturnType<typeof makeCtx>['ctx'], method: string, path: string) => createApp(ctx, 'tok').request(path, { method, headers: auth })

test('box_* tools call the sandbox slot', async () => {
  const box = new FakeBox()
  const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'uname -a' })], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } as never })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    assert.deepEqual(box.commands, ['uname -a'])
  } finally { cleanup() }
})

test('a Bot overridden to a missing sandbox provider gets the SlotError text as the tool result', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'ls' })], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { capabilities: { sandbox: 'nope' }, approvalModes: { box_shell: 'always-allow' } as never })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    assert.match(JSON.stringify(claude.calls[1]!.messages), /provider \\"nope\\" is not available/)
  } finally { cleanup() }
})

test('deleting a Bot calls the provider reset; /box and /box/reset answer from the plugin', async () => {
  const box = new FakeBox()
  const resets: string[] = []
  box.reset = async (id?: string) => void resets.push(id!)
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), box)
  try {
    const id = ctx.agents.create({ name: 'B' }).id
    const r = await call(ctx, 'GET', `/api/agents/${id}/box`)
    assert.deepEqual(await r.json() as BoxResponse, { state: 'running', provider: 'fake', label: 'fake-box' })
    assert.equal((await call(ctx, 'POST', `/api/agents/${id}/box/reset`)).status, 200)
    assert.deepEqual(resets, [id])
    assert.equal((await call(ctx, 'POST', `/api/agents/nope/box/reset`)).status, 404)
    // provider not installed: GET never throws, reset is a 503
    ctx.agents.update(id, { capabilities: { sandbox: 'nope' } })
    assert.deepEqual(await (await call(ctx, 'GET', `/api/agents/${id}/box`)).json(), { state: 'unavailable', provider: 'nope', label: '' })
    assert.equal((await call(ctx, 'POST', `/api/agents/${id}/box/reset`)).status, 503)
    ctx.agents.update(id, { capabilities: {} })
    assert.equal((await call(ctx, 'DELETE', `/api/agents/${id}`)).status, 200)
    assert.deepEqual(resets, [id, id])
  } finally { cleanup() }
})

test('the docker provider labels with boxName and the plugin consumes only the sandbox', () => {
  assert.equal(createDockerBox('img').label('a1'), boxName('a1'))
  assert.deepEqual(computer.consumes, ['sandbox'])
  assert.deepEqual(computer.provides?.map((p) => `${p.slot}:${p.id}`), ['sandbox:docker', 'browser:box'])
})
