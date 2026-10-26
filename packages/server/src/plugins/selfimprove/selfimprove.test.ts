import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { files } from '../files/tools.js'
import selfimprove, { exportPrompt } from './index.js'

const setup = () => {
  const m = makeCtx(new FakeClaude([]))
  const agent = m.ctx.agents.ensureMain()
  const t = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
  const log = (i: Record<string, unknown>) => selfimprove.tools[0]!.run({ wanted: 'read my DOCX comments', why: 'no tool', ...i }, { ctx: m.ctx, t } as never)
  const all = () => files(m.ctx).list(agent.id).filter((f) => f.path?.startsWith('self-improvement/'))
  const app = createApp(m.ctx, 'tok')
  const post = (id: string, body = '{}') => app.request(`/api/selfimprove/${id}/resolve`, { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body })
  const get = (p: string) => app.request(p, { headers: { authorization: 'Bearer tok' } })
  return { ...m, agent, log, all, post, get }
}

test('logging writes a self-contained Library file with Bot and session', async () => {
  const s = setup()
  const out = await s.log({ title: 'Read DOCX comments', tried: 'file_read', fix: 'parse comments.xml', context: 'tool file_read' })
  assert.match(out, /self-improvement\/read-docx-comments\.md/)
  const f = s.all()[0]!
  assert.match(f.text, /status: open\ncount: 1/)
  for (const x of ['read my DOCX comments', 'file_read', 'no tool', 'parse comments.xml', s.agent.id, s.agent.currentSessionId]) assert.ok(f.text.includes(x), x)
  s.cleanup()
})

test('secrets are redacted before storing', async () => {
  const s = setup()
  await s.log({ title: 'x', context: 'key sk-abcdefghijklmnopqrstuvwxyz123456 and Bearer abcdefghijklmnopqrstuvwxyz0123 password=hunter2hunter2 AKIAABCDEFGHIJKLMNOP' })
  assert.doesNotMatch(s.all()[0]!.text, /sk-abc|abcdefghijklmnopqrstuvwxyz0123|hunter2|AKIA/)
  s.cleanup()
})

test('a repeat merges: count, last seen, capped occurrences; similar titles merge; resolve then recurrence reopens', async () => {
  const s = setup()
  await s.log({ title: 'Read DOCX comments' })
  await s.log({ title: 'read docx comments!' })
  assert.match(await s.log({ title: 'Read the DOCX comments' }), /seen 3x/)
  for (let i = 0; i < 15; i++) await s.log({ title: 'Read DOCX comments', why: `n${i}` })
  assert.equal(s.all().length, 1)
  const f = s.all()[0]!
  assert.match(f.text, /count: 18/)
  assert.equal(f.text.match(/^- 20/gm)!.length, 10)
  assert.ok(f.text.includes('n14') && !f.text.includes('n0\n'))
  assert.equal((await s.post(f.id)).status, 200)
  assert.match(s.all()[0]!.text, /status: resolved/)
  assert.match(await s.log({ title: 'Read DOCX comments' }), /reopened/)
  assert.match(s.all()[0]!.text, /status: open/)
  s.cleanup()
})

test('export prompt holds only open gaps', async () => {
  const s = setup()
  assert.equal(exportPrompt(s.ctx), '')
  await s.log({ title: 'Gap one' })
  await s.log({ title: 'Gap two', wanted: 'send a fax' })
  await s.post(s.all().find((f) => f.path!.includes('gap-two'))!.id)
  const p = ((await (await s.get('/api/selfimprove/prompt')).json()) as { prompt: string }).prompt
  assert.ok(p.includes('Gap one') && p.includes('read my DOCX comments') && !p.includes('send a fax'))
  s.cleanup()
})

test('plugin off: tool gone, routes refuse', async () => {
  const s = setup()
  assert.ok(s.ctx.plugins.activeFor(s.agent).some((m) => m.id === 'selfimprove'))
  s.ctx.settings.put({ disabledPlugins: ['selfimprove'] })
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
