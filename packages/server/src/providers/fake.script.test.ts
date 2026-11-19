import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { ToolInputEvent } from '@boathouse/protocol'
import { writeFakeScript } from '../../../../scripts/genui-bench/golden.js'
import { uis } from '../plugins/genui/tools.js'
import { makeCtx, waitFor } from '../testutil.js'
import { createFakeClaude } from './fake.js'

test('BOATHOUSE_FAKE_SCRIPT: a matching prompt makes the fake model call ui_render, then say Done.', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-script-'))
  const file = path.join(dir, 'script.json')
  writeFakeScript(file)
  const script = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, { match: string; input: { title: string; spec: string } }>
  const want = script['budget-calculator']!
  process.env.BOATHOUSE_FAKE_SCRIPT = file
  const { ctx, cleanup } = makeCtx(createFakeClaude())
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'genui'] })
    const seen: ToolInputEvent[] = []
    ctx.hub.subscribe((ch, p) => ch === 'toolinput' && seen.push(p as ToolInputEvent))
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: want.match.toUpperCase() })
    await waitFor(() => uis(ctx).list().length > 0)
    await ctx.loop.idle(main.id)

    const ui = uis(ctx).list()[0]!
    assert.equal(ui.spec, want.input.spec)
    assert.equal(ui.title, want.input.title)
    const art = JSON.stringify(ctx.db.prepare("SELECT * FROM entries WHERE kind='artifact'").all())
    assert.ok(art.includes(ui.id), art)
    assert.ok(JSON.stringify(ctx.db.prepare("SELECT * FROM entries").all()).includes('Done.'), 'final text after the tool result')

    assert.ok(seen.length >= 2 && seen.every((e) => e.name === 'ui_render'))
    assert.equal(seen.at(-1)!.done, true)
    assert.equal(JSON.parse(seen.at(-1)!.input).spec, want.input.spec)
    assert.equal(seen.at(-1)!.input.startsWith(seen[0]!.input), true)

    // no match: the echo reply, unchanged
    const before = uis(ctx).list().length
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2', text: 'something unrelated' })
    await ctx.loop.idle(main.id)
    assert.equal(uis(ctx).list().length, before)
    assert.ok(JSON.stringify(ctx.db.prepare("SELECT * FROM entries").all()).includes('something unrelated'))
  } finally {
    delete process.env.BOATHOUSE_FAKE_SCRIPT
    cleanup()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('BOATHOUSE_FAKE_SCRIPT holdMs: the reply after the tool result waits, and stops at abort', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-hold-'))
  const file = path.join(dir, 'script.json')
  fs.writeFileSync(file, JSON.stringify({ h: { match: 'hold me', tool: 'calendar_list', input: {}, holdMs: 300 } }))
  process.env.BOATHOUSE_FAKE_SCRIPT = file
  try {
    const c = createFakeClaude()
    const h = { start() {}, delta() {} } as never
    const msgs = [{ role: 'user', content: 'Hold me please' }, { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'calendar_list', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }] }]
    const t0 = Date.now()
    await c.stream({ model: 'm', messages: msgs } as never, h)
    assert.ok(Date.now() - t0 >= 280, 'held')
    const ac = new AbortController(), t1 = Date.now()
    setTimeout(() => ac.abort(), 30)
    await c.stream({ model: 'm', messages: msgs, signal: ac.signal } as never, h)
    assert.ok(Date.now() - t1 < 250, 'abort ends the hold')
  } finally {
    delete process.env.BOATHOUSE_FAKE_SCRIPT
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('BOATHOUSE_FAKE_SCRIPT failWith: the matched call fails and the loop records an error entry', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-fail-'))
  const file = path.join(dir, 'script.json')
  fs.writeFileSync(file, JSON.stringify({ f: { match: 'break me', tool: 'calendar_list', input: {}, failWith: 'Scripted failure' } }))
  process.env.BOATHOUSE_FAKE_SCRIPT = file
  const { ctx, cleanup } = makeCtx(createFakeClaude())
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'Break me' })
    await ctx.loop.idle(main.id)
    assert.equal(ctx.tx.lastFailed()[main.id]?.sessionId, main.currentSessionId)
  } finally {
    delete process.env.BOATHOUSE_FAKE_SCRIPT
    cleanup()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
