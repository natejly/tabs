import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { recover } from '../ctx.js'
import { FakeClaude, makeCtx, text } from '../testutil.js'

/** A Bot saved before the cut: written straight to the collection, because Agents.update now rejects the removed ids. */
const stale = (ctx: ReturnType<typeof makeCtx>['ctx'], skills: string[]) => {
  const main = ctx.agents.ensureMain()
  const raw = ctx.db.prepare('SELECT data FROM agents WHERE id = ?').get(main.id) as { data: string }
  const row = JSON.parse(raw.data) as { plugins: string[]; skills?: string[] }
  row.plugins = [...row.plugins, 'coding']
  row.skills = skills
  ctx.db.prepare('UPDATE agents SET data = ? WHERE id = ?').run(JSON.stringify(row), main.id)
  return main.id
}

test('boot strips the coding plugin and the shipped coding skill from a Bot, removes the skill, and a second boot changes nothing', async () => {
  const claude = new FakeClaude([[text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    ctx.skills.ensureBuiltin('coding', 'old shipped skill', 'old body') // what an older boot pinned
    const id = stale(ctx, ['coding'])
    assert.throws(() => ctx.agents.update(id, { plugins: ctx.agents.get(id)!.plugins }), /Unknown plugin "coding"/) // the failure the migration prevents
    await recover(ctx)
    const once = ctx.agents.get(id)!
    assert.ok(!once.plugins!.includes('coding') && once.plugins!.includes('memory'))
    assert.ok(!once.skills!.includes('coding'))
    assert.equal(ctx.skills.get('coding'), undefined)
    ctx.agents.update(id, { plugins: once.plugins, skills: once.skills }) // a toggle now saves
    await recover(ctx)
    assert.deepEqual([ctx.agents.get(id)!.plugins, ctx.agents.get(id)!.skills], [once.plugins, once.skills])
    await ctx.loop.sendPrompt({ agentId: id, messageId: 'm1', text: 'hi' })
    await ctx.loop.idle(id)
    assert.deepEqual(ctx.tx.page(id).flatMap((e) => (e.body.kind === 'error' ? [e.body.kind] : [])), [])
  } finally { cleanup() }
})

test('a granted coding skill the owner wrote themselves is left alone', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownskill-'))
  try {
    fs.mkdirSync(path.join(dir, 'coding'))
    fs.writeFileSync(path.join(dir, 'coding', 'SKILL.md'), '---\nname: coding\ndescription: my own notes on coding\n---\nMy rules.\n')
    ctx.skills.installFromPath(path.join(dir, 'coding'))
    const id = stale(ctx, ['coding'])
    await recover(ctx)
    assert.ok(ctx.agents.get(id)!.skills!.includes('coding'))
    assert.ok(!ctx.agents.get(id)!.plugins!.includes('coding'))
    assert.ok(ctx.skills.get('coding'))
  } finally { fs.rmSync(dir, { recursive: true, force: true }); cleanup() }
})
