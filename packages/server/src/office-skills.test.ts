import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { recover } from './ctx.js'
import { kvSet } from './db.js'
import { migrateOfficeSkills, OFFICE_SKILLS } from './plugins/core/office-skills.js'
import { FakeClaude, makeCtx } from './testutil.js'

test('deck skills are pinned, enabled for existing and later Bots once, and repaired when tampered', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const old = ctx.agents.create({ name: 'Old' })
  await recover(ctx)
  for (const s of OFFICE_SKILLS) {
    assert.equal(ctx.skills.get(s)?.source, 'builtin', s)
    assert.ok(ctx.skills.verified(s), s)
    assert.ok(ctx.agents.get(old.id)!.skills!.includes(s), s)
    assert.ok(ctx.agents.get(ctx.agents.ensureMain().id)!.skills!.includes(s), s)
  }
  assert.match(ctx.skills.get('pptx')!.description, /PowerPoint/)
  const late = ctx.agents.create({ name: 'Late' })
  migrateOfficeSkills(ctx)
  assert.ok(OFFICE_SKILLS.every((s) => ctx.agents.get(late.id)!.skills!.includes(s)))
  // owner opt-out sticks; tampering is repaired
  ctx.agents.update(late.id, { skills: [] })
  fs.appendFileSync(`${ctx.skills.dir('pptx')}/SKILL.md`, 'evil')
  migrateOfficeSkills(ctx)
  assert.deepEqual(ctx.agents.get(late.id)!.skills, [])
  assert.ok(ctx.skills.verified('pptx'))
  cleanup()
})

test('migrateOfficeSkills is idempotent and survives corrupt bookkeeping', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const a = ctx.agents.create({ name: 'A' })
  migrateOfficeSkills(ctx)
  migrateOfficeSkills(ctx)
  assert.equal(ctx.agents.get(a.id)!.skills!.filter((s) => s === 'pptx').length, 1)
  kvSet(ctx.db, 'officeskills.granted', '{not json')
  assert.doesNotThrow(() => migrateOfficeSkills(ctx))
  kvSet(ctx.db, 'officeskills.granted', '"str"')
  assert.doesNotThrow(() => migrateOfficeSkills(ctx))
  cleanup()
})

test('shipped deck skills have valid frontmatter, short descriptions and stay under 120 lines', () => {
  for (const s of OFFICE_SKILLS) {
    const src = fs.readFileSync(new URL(`../../../docs/skills/${s}/SKILL.md`, import.meta.url), 'utf8')
    assert.match(src, new RegExp(`^---\\nname: ${s}\\ndescription: .{20,300}\\n---\\n`), s)
    assert.ok(src.split('\n').length <= 120, `${s} is ${src.split('\n').length} lines`)
  }
})

test('pptx skill tells Bots to turn off auto-fit', () => {
  const src = fs.readFileSync(new URL('../../../docs/skills/pptx/SKILL.md', import.meta.url), 'utf8')
  assert.ok(src.includes('MSO_AUTO_SIZE.NONE') && src.includes("fit: 'none'"))
})

test('deck skills use the deck_* tools only, never the box', () => {
  for (const s of OFFICE_SKILLS) {
    const src = fs.readFileSync(new URL(`../../../docs/skills/${s}/SKILL.md`, import.meta.url), 'utf8')
    for (const t of ['deck_build', 'deck_render', 'deck_check', 'deck_view']) assert.ok(src.includes(t), `${s} lacks ${t}`)
    assert.ok(!/home\/box|box_shell|box_view_image|soffice|`deliver`/.test(src), `${s} mentions the box`)
  }
})
