import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { recover } from './ctx.js'
import { migrateOfficeSkills, OFFICE_SKILLS } from './plugins/core/office-skills.js'
import { FakeClaude, makeCtx } from './testutil.js'

test('deck skills are pinned and repaired when tampered, but no longer granted to any Bot', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const old = ctx.agents.create({ name: 'Old' })
  await recover(ctx)
  for (const s of OFFICE_SKILLS) {
    assert.equal(ctx.skills.get(s)?.source, 'builtin', s)
    assert.ok(ctx.skills.verified(s), s)
    assert.ok(!ctx.agents.get(old.id)!.skills?.includes(s), s)
    assert.ok(!ctx.agents.get(ctx.agents.ensureMain().id)!.skills?.includes(s), s)
  }
  assert.match(ctx.skills.get('pptx')!.description, /PowerPoint/)
  // an owner's existing grant is left alone; tampering is repaired
  const late = ctx.agents.create({ name: 'Late', skills: ['pptx'] })
  fs.appendFileSync(`${ctx.skills.dir('pptx')}/SKILL.md`, 'evil')
  migrateOfficeSkills(ctx)
  assert.deepEqual(ctx.agents.get(late.id)!.skills, ['pptx'])
  assert.ok(ctx.skills.verified('pptx'))
  cleanup()
})

test('migrateOfficeSkills is idempotent', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  migrateOfficeSkills(ctx)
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
