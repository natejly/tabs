import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { createApp } from './http.js'
import { recover } from './ctx.js'
import { migrateGuide, GUIDE_SKILL, guideSkill, guideText } from './plugins/core/guide.js'
import core from './plugins/core/index.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'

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

test('the guide skill holds every section once, each in reach by its title, and has room to grow', async () => {
  const { body, files } = guideSkill()
  const sections = guideText().split(/^(?=## )/m).slice(1)
  for (const s of sections) assert.equal([body, ...Object.values(files)].filter((t) => t.includes(s.trimEnd())).length, 1, s.slice(0, 40))
  for (const [f, t] of Object.entries(files)) assert.ok(body.includes(`\`${f}\`: ${/^## (.*)/.exec(t)![1]!.trim()}`), `${f} is not in the list`)
  assert.ok(body.length < 30_000, `SKILL.md is ${body.length} characters: every question about the app loads it`)
  // Two sections of one name, and a guide of any length.
  const long = guideSkill(`# G\n\n${['Vault', 'Vault', 'A/B: c?'].map((t) => `## ${t}\n\n${t.repeat(60_000)}\n\n`).join('')}`)
  assert.deepEqual(Object.keys(long.files), ['vault.md', 'vault-2.md', 'a-b-c.md'])
  // What a Bot does with it.
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  migrateGuide(ctx)
  assert.deepEqual(ctx.skills.get(GUIDE_SKILL)!.files, ['SKILL.md', ...Object.keys(files)].sort())
  assert.equal(fs.readFileSync(`${ctx.skills.dir(GUIDE_SKILL)}/vault.md`, 'utf8'), files['vault.md'])
  cleanup()
})

test('a Bot on the default tool search can read a section straight after the skill, with no search or load step', async () => {
  const claude = new FakeClaude([[toolUse('g1', 'skill', { name: GUIDE_SKILL })], [toolUse('g2', 'skill_file', { name: GUIDE_SKILL, path: 'vault.md' })], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    ctx.settings.put({ loop: { toolSearch: 'auto' } }, 'owner') // the product default (makeCtx turns it off)
    const id = ctx.agents.ensureMain().id
    migrateGuide(ctx)
    for (const provider of ['anthropic', 'openai', 'claude-cli'] as const) {
      const snap = buildSnapshot(ctx, ctx.agents.get(id)!, { provider })
      const names = snap.params.map((p) => (p as { name?: string }).name)
      assert.ok(names.includes('load_tools') || names.includes('tool_search'), `${provider}: some tools wait behind a search`)
      for (const n of ['skill', 'skill_file']) assert.ok(names.includes(n), `${provider}: ${n} is not offered`)
    }
    await ctx.loop.sendPrompt({ agentId: id, messageId: 'm1', text: 'How do I use the vault?' })
    await ctx.loop.idle(id)
    const b = ctx.tx.toolCall('g2')?.body
    assert.equal(b?.kind === 'tool_call' && b.output, guideSkill().files['vault.md'])
  } finally { cleanup() }
})

test('a built-in skill that cannot be installed does not cost a new Bot the others', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const real = ctx.skills.ensureBuiltin.bind(ctx.skills)
  ctx.skills.ensureBuiltin = (name, ...rest) => { if (name === GUIDE_SKILL) throw new Error('too big'); return real(name, ...rest) }
  await assert.rejects(async () => core.migrate!(ctx), /too big/)
  for (const n of ['how-boathouse-works', 'keyboard-shortcuts', 'pptx', 'docx', 'xlsx']) assert.ok(ctx.skills.verified(n), n)
  cleanup()
})

test('persona hints at the guide skill; GET /api/guide serves the guide behind auth', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  await recover(ctx)
  const a = ctx.agents.ensureMain()
  const sys = (await buildSystem(ctx, a, buildSnapshot(ctx, a))).map((b) => b.text).join('\n')
  assert.match(sys, /read the boathouse-guide skill/)
  assert.match(sys, /boathouse-guide: How Tabs works/)
  const app = createApp(ctx, 'tok')
  assert.equal((await app.request('/api/guide')).status, 401)
  const r = (await (await app.request('/api/guide', { headers: { authorization: 'Bearer tok' } })).json()) as { content: string }
  assert.equal(r.content, guideText())
  cleanup()
})

test('migrateGuide is idempotent and survives corrupt bookkeeping', async () => {
  const { kvSet } = await import('./db.js')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const a = ctx.agents.create({ name: 'A' })
  migrateGuide(ctx)
  migrateGuide(ctx)
  assert.equal(ctx.agents.get(a.id)!.skills!.filter((s) => s === GUIDE_SKILL).length, 1)
  kvSet(ctx.db, 'guide.granted', '{not json')
  assert.doesNotThrow(() => migrateGuide(ctx))
  kvSet(ctx.db, 'guide.granted', '"str"')
  assert.doesNotThrow(() => migrateGuide(ctx))
  cleanup()
})

test('guide API rejects wrong tokens; guide uses Dev mode wording', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  assert.equal((await app.request('/api/guide', { headers: { authorization: 'Bearer nope' } })).status, 401)
  assert.doesNotMatch(guideText(), /advanced mode/i)
  assert.ok(guideText().trim().length > 500)
  cleanup()
})
