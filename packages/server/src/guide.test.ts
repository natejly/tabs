import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { createApp } from './http.js'
import { recover } from './ctx.js'
import { migrateGuide, GUIDE_SKILL, guideText } from './plugins/core/guide.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'

const commandsSrc = fs.readFileSync(new URL('../../desktop/src/renderer/src/lib/commands.ts', import.meta.url), 'utf8')

test('the guide mentions every slash command', () => {
  const names = [...commandsSrc.matchAll(/(?:\bname: |\bpane\()'([\w-]+)'/g)].map((m) => m[1]!)
  assert.ok(names.length >= 10)
  const guide = guideText()
  for (const n of names) assert.ok(guide.includes(`\`/${n}`), `guide is missing /${n}`)
})

test('the guide skill is installed, enabled for existing and later Bots, and pinned from the repo file', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const old = ctx.agents.create({ name: 'Old' })
  await recover(ctx)
  assert.equal(ctx.skills.get(GUIDE_SKILL)?.source, 'builtin')
  assert.ok(ctx.skills.verified(GUIDE_SKILL))
  assert.ok(ctx.agents.get(old.id)!.skills!.includes(GUIDE_SKILL))
  assert.ok(ctx.agents.get(ctx.agents.ensureMain().id)!.skills!.includes(GUIDE_SKILL))
  const late = ctx.agents.create({ name: 'Late' })
  migrateGuide(ctx)
  assert.ok(ctx.agents.get(late.id)!.skills!.includes(GUIDE_SKILL))
  // owner opt-out sticks; tampering is repaired
  ctx.agents.update(late.id, { skills: [] })
  fs.appendFileSync(`${ctx.skills.dir(GUIDE_SKILL)}/SKILL.md`, 'evil')
  migrateGuide(ctx)
  assert.deepEqual(ctx.agents.get(late.id)!.skills, [])
  assert.ok(ctx.skills.verified(GUIDE_SKILL))
  cleanup()
})

test('persona hints at the guide skill; GET /api/guide serves the guide behind auth', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  await recover(ctx)
  const a = ctx.agents.ensureMain()
  const sys = buildSystem(ctx, a, buildSnapshot(ctx, a)).map((b) => b.text).join('\n')
  assert.match(sys, /read the boathouse-guide skill/)
  assert.match(sys, /boathouse-guide: How Boathouse works/)
  const app = createApp(ctx, 'tok')
  assert.equal((await app.request('/api/guide')).status, 401)
  const r = (await (await app.request('/api/guide', { headers: { authorization: 'Bearer tok' } })).json()) as { content: string }
  assert.equal(r.content, guideText())
  cleanup()
})
