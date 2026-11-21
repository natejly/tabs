import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { kvSet } from '../../db.js'
import { FakeClaude, makeCtx } from '../../testutil.js'

test('voiceAckMs: default 1200, old flat write and plugins write both read back', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const ack = () => Number(ctx.settings.pluginSetting('voice', 'voiceAckMs') ?? 1200)
    assert.equal(ack(), 1200)
    kvSet(ctx.db, 'settings', JSON.stringify({ voiceAckMs: 900 }))
    assert.equal(ack(), 900)
    kvSet(ctx.db, 'settings', JSON.stringify({ plugins: { voice: { voiceAckMs: 300 } } }))
    assert.equal(ack(), 300)
    ctx.settings.put({ plugins: { voice: { voiceAckMs: 2000 } } }, 'owner')
    assert.equal(ack(), 2000)
    assert.equal(ctx.settings.get().voiceAckMs, 2000) // flat key mirrored for older clients
  } finally { cleanup() }
})

test('turn model: dropTurnModel returns who set it, once', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const bot = ctx.agents.update(main.id, { model: '' })
    const base = ctx.settings.modelFor(bot)
    ctx.settings.setTurnModel(main.id, 'local:turn', 'voice')
    assert.equal(ctx.settings.modelFor(bot), 'local:turn')
    assert.equal(ctx.settings.dropTurnModel(main.id), 'voice')
    assert.equal(ctx.settings.dropTurnModel(main.id), undefined)
    assert.equal(ctx.settings.modelFor(bot), base)
    ctx.settings.setTurnModel(main.id, 'local:turn')
    assert.equal(ctx.settings.dropTurnModel(main.id), 'turn')
  } finally { cleanup() }
})

test('loop.ts has no voice-specific escalation', () => {
  const src = fs.readFileSync(new URL('../../loop.ts', import.meta.url), 'utf8')
  assert.ok(!src.includes("'voice.escalated'"))
  assert.ok(!src.includes('voice_speak'))
  assert.ok(src.includes('.escalated`'))
})
