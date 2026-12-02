import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recover } from './ctx.js'
import { APP_SKILL, appSkillFiles, migrateAppSkill } from './plugins/core/appskill.js'
import { FakeClaude, makeCtx } from './testutil.js'

test('the app guide skill ships its area files, is pinned from the repo and enabled once per Bot', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const old = ctx.agents.create({ name: 'Old' })
  await recover(ctx)
  const s = ctx.skills.verified(APP_SKILL)!
  assert.equal(s.source, 'builtin')
  assert.deepEqual(s.files, Object.keys(appSkillFiles()).sort())
  assert.ok(s.files.length >= 7)
  assert.ok(s.description.length <= 400 && /where|how the app/i.test(s.description))
  assert.ok(ctx.agents.get(old.id)!.skills!.includes(APP_SKILL))
  ctx.agents.update(old.id, { skills: [] }) // owner opt-out sticks
  migrateAppSkill(ctx)
  assert.deepEqual(ctx.agents.get(old.id)!.skills, [])
  assert.equal(ctx.skills.ensureBuiltin(APP_SKILL, s.description, '', {}), true) // a changed set is repaired, then stable
  migrateAppSkill(ctx)
  assert.ok(ctx.skills.verified(APP_SKILL))
  assert.match(appSkillFiles()['workbench.md'], /Skip permissions from your mode menu[\s\S]*session's mode chip[\s\S]*still ask[\s\S]*cannot switch either/) // owner-only route for coding sessions
  cleanup()
})
