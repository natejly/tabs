import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { kvGet } from '../../db.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { createFile, files } from '../files/tools.js'
import selfimprove, { exportPrompt, resolveGap, type GapRec } from './index.js'

const setup = () => {
  const m = makeCtx(new FakeClaude([]))
  const agent = m.ctx.agents.ensureMain()
  const t = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
  const log = (i: Record<string, unknown>) => selfimprove.tools[0]!.run({ wanted: 'read my DOCX comments', why: 'no tool', ...i }, { ctx: m.ctx, t } as never)
  const lib = () => files(m.ctx).list(agent.id).filter((f) => f.path?.startsWith('self-improvement/'))
  const all = () => (JSON.parse(kvGet(m.ctx.db, 'selfimprove.gaps') ?? '[]') as GapRec[])
  const manage = (i: Record<string, unknown>) => selfimprove.tools[1]!.run(i, { ctx: m.ctx, t } as never)
  const app = createApp(m.ctx, 'tok')
  const get = (p: string) => app.request(p, { headers: { authorization: 'Bearer tok' } })
  return { ...m, agent, log, all, lib, manage, get }
}

test('logging records a self-contained gap with Bot and session, and writes nothing to the Library', async () => {
  const s = setup()
  const out = await s.log({ title: 'Read DOCX comments', tried: 'file_read', fix: 'parse comments.xml', context: 'tool file_read' })
  assert.match(out, /read-docx-comments/)
  assert.equal(s.lib().length, 0)
  assert.ok(!files(s.ctx).list(s.agent.id).some((f) => /self-improvement/.test(f.path ?? '')))
  const g = s.all()[0]!, text = g.occ.join('')
  assert.equal(g.status, 'open'); assert.equal(g.count, 1)
  for (const x of ['read my DOCX comments', 'file_read', 'no tool', 'parse comments.xml', s.agent.id, s.agent.currentSessionId]) assert.ok(text.includes(x), x)
  s.cleanup()
})

test('secrets are redacted before storing', async () => {
  const s = setup()
  await s.log({ title: 'x', context: 'key sk-abcdefghijklmnopqrstuvwxyz123456 and Bearer abcdefghijklmnopqrstuvwxyz0123 password=hunter2hunter2 AKIAABCDEFGHIJKLMNOP' })
  assert.doesNotMatch(s.all()[0]!.occ.join(''), /sk-abc|abcdefghijklmnopqrstuvwxyz0123|hunter2|AKIA/)
  s.cleanup()
})

test('a repeat merges: count, last seen, capped occurrences; similar titles merge; resolve then recurrence reopens', async () => {
  const s = setup()
  await s.log({ title: 'Read DOCX comments' })
  await s.log({ title: 'read docx comments!' })
  assert.match(await s.log({ title: 'Read the DOCX comments' }), /seen 3x/)
  for (let i = 0; i < 15; i++) await s.log({ title: 'Read DOCX comments', why: `n${i}` })
  assert.equal(s.all().length, 1)
  const f = s.all()[0]!, text = f.occ.join('')
  assert.equal(f.count, 18)
  assert.equal(text.match(/^- 20/gm)!.length, 10)
  assert.ok(text.includes('n14') && !text.includes('n0\n'))
  assert.match(await s.manage({ action: 'resolve', path: f.id }), /Resolved/)
  assert.equal(s.all()[0]!.status, 'resolved')
  assert.match(await s.log({ title: 'Read DOCX comments' }), /reopened/)
  assert.equal(s.all()[0]!.status, 'open')
  s.cleanup()
})

test('export prompt holds only open gaps', async () => {
  const s = setup()
  assert.equal(exportPrompt(s.ctx), '')
  await s.log({ title: 'Gap one' })
  await s.log({ title: 'Gap two', wanted: 'send a fax' })
  resolveGap(s.ctx, s.all().find((g) => g.id.includes('gap-two'))!.id)
  const p = ((await (await s.get('/api/selfimprove/prompt')).json()) as { prompt: string }).prompt
  assert.ok(p.includes('Gap one') && p.includes('read my DOCX comments') && !p.includes('send a fax'))
  s.cleanup()
})

test('plugin off: tool gone, routes refuse', async () => {
  const s = setup()
  assert.ok(s.ctx.plugins.activeFor(s.agent).some((m) => m.id === 'selfimprove'))
  s.ctx.settings.put({ disabledPlugins: ['selfimprove'] }, 'owner')
  assert.ok(!s.ctx.plugins.activeFor(s.agent).some((m) => m.id === 'selfimprove'))
  assert.equal((await s.get('/api/selfimprove/prompt')).status, 404)
  s.cleanup()
})

test('migrate gives existing Bots the plugin once; a later removal sticks', () => {
  const s = setup()
  s.ctx.agents.update(s.agent.id, { plugins: ['core', 'memory'] })
  selfimprove.migrate!(s.ctx)
  assert.ok(s.ctx.agents.get(s.agent.id)!.plugins!.includes('selfimprove'))
  s.ctx.agents.update(s.agent.id, { plugins: ['core'] })
  selfimprove.migrate!(s.ctx)
  assert.ok(!s.ctx.agents.get(s.agent.id)!.plugins!.includes('selfimprove'))
  s.cleanup()
})

test('#610: old self-improvement/*.md files import once into the gaps row, and resolve takes the old path', async () => {
  const s = setup()
  const mk = (slug: string, status: string, title: string) =>
    createFile(s.ctx, s.agent.id, `self-improvement/${slug}.md`, `---\nstatus: ${status}\ncount: 3\nfirst: 2026-10-01T00:00:00.000Z\nlast: 2026-10-05T00:00:00.000Z\ntitle: ${title}\n---\n# ${title}\n\n## Occurrences\n- 2026-10-01 10:00 · Main\n  - Wanted: a\n- 2026-10-05 10:00 · Main\n  - Wanted: b\n`, 'agent')
  mk('read-docx-comments', 'open', 'Read DOCX comments'); mk('send-faxes', 'resolved', 'Send faxes')
  await selfimprove.migrate!(s.ctx)
  assert.deepEqual(s.all().map((g) => [g.id, g.status, g.count, g.occ.length]), [['read-docx-comments', 'open', 3, 2], ['send-faxes', 'resolved', 3, 2]])
  assert.equal(s.lib().length, 2)
  await selfimprove.migrate!(s.ctx)
  assert.equal(s.all().length, 2)
  assert.match(await s.manage({ action: 'resolve', path: 'self-improvement/read-docx-comments.md' }), /Resolved read-docx-comments/)
  assert.equal(s.all()[0]!.status, 'resolved')
  s.cleanup()
})
