import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHEAT_SHEET } from '@boathouse/protocol'
import { recover } from './ctx.js'
import { migrateShortcutsSkill, SHORTCUTS_SKILL, shortcutsBody } from './plugins/core/shortcutsskill.js'
import { FakeClaude, makeCtx } from './testutil.js'

test('the shortcuts skill lists every registry row with Mac and Windows/Linux keys', () => {
  const body = shortcutsBody()
  assert.match(body, /⌘T \/ ⌘N \(Windows and Linux: Ctrl\+T \/ Ctrl\+N\)/)
  assert.match(body, /⌘O[^\n]*\(Windows and Linux: Ctrl\+O[^\n]*\)/)
  assert.match(body, /⌘⇧A \(Windows and Linux: Ctrl\+Shift\+A\)/)
  assert.doesNotMatch(body, /\bMod\b/)
  for (const g of CHEAT_SHEET) { assert.ok(body.includes(`## ${g.group}`)); for (const [, d] of g.rows) assert.ok(body.includes(d.slice(0, 20).replace(/\bMod\b.*/, '')), d) }
})

test('the skill is pinned at boot and enabled once per Bot; an owner opt-out sticks', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const bot = ctx.agents.create({ name: 'Old' })
  await recover(ctx)
  const s = ctx.skills.verified(SHORTCUTS_SKILL)!
  assert.equal(s.source, 'builtin')
  assert.ok(s.description.length <= 400)
  assert.ok(ctx.agents.get(bot.id)!.skills!.includes(SHORTCUTS_SKILL))
  ctx.agents.update(bot.id, { skills: [] })
  migrateShortcutsSkill(ctx)
  assert.deepEqual(ctx.agents.get(bot.id)!.skills, [])
  cleanup()
})
