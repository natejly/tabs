import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { Ctx } from './ctx.js'
import { createApp } from './http.js'
import notifyPlugin from './plugins/notify/index.js'
import { newRec } from './plugins/claude-code/fakesdk.js'
import { canUseToolFor } from './plugins/claude-code/perms.js'
import { clear, clock, net, post, push, resetPushLimits } from './plugins/notify/push.js'
import { open } from './secrets.js'
import { recentErrors } from './errors.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'
import { buildSnapshot } from './snapshot.js'
import type { ToolCtx } from './tools/types.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const real = net.fetch
let calls: { url: string; init: RequestInit }[] = []
let reply: () => Response | Promise<Response> = () => new Response('ok')
beforeEach(() => {
  calls = []
  reply = () => new Response('ok')
  resetPushLimits()
  net.fetch = async (url, init) => { calls.push({ url: String(url), init: init ?? {} }); return reply() }
})
afterEach(() => { net.fetch = real; clock.now = () => Date.now() })

const mk = (script: ConstructorParameters<typeof FakeClaude>[0] = []) => {
  const m = makeCtx(new FakeClaude(script))
  const app = createApp(m.ctx, 'tok')
  const put = (b: unknown) => app.request('/api/apps/notify', { method: 'PUT', headers: H, body: JSON.stringify(b) })
  const topicOf = (ctx: Ctx) => open(ctx.cfg.dataRoot, (ctx.store<{ topicSealed: string }>('notify_config').get('main'))!.topicSealed)
  return { ...m, app, put, topicOf, main: m.ctx.agents.ensureMain() }
}

test('config: generated topic is returned once, masked after; validation; https only', async () => {
  const t = mk()
  try {
    assert.deepEqual(await (await t.app.request('/api/apps/notify', { headers: H })).json(), { configured: false, provider: 'ntfy', server: 'https://ntfy.sh' })
    const r = (await (await t.put({})).json()) as { generatedTopic: string; topic: string; link: string }
    assert.match(r.generatedTopic, /^boathouse-[a-z2-7]{20}$/)
    assert.ok(r.link.startsWith('ntfy://ntfy.sh/boathouse-'))
    assert.notEqual(r.topic, r.generatedTopic)
    assert.match(r.topic, /^bo….{2}$/)
    const g = await (await t.app.request('/api/apps/notify', { headers: H })).text()
    assert.ok(!g.includes(r.generatedTopic))
    assert.equal(t.topicOf(t.ctx), r.generatedTopic)
    assert.equal((await t.put({ topic: 'a b' })).status, 400)
    assert.equal((await t.put({ topic: 'short' })).status, 400)
    assert.equal((await t.put({ server: 'http://evil.example' })).status, 400)
    assert.equal((await t.put({ server: 'https://user:pw@ntfy.example' })).status, 400)
    assert.equal((await t.put({ server: 'http://localhost:8080' })).status, 200)
    assert.equal((await t.put({ topic: 'my_own-topic1' })).status, 200)
    assert.equal(t.topicOf(t.ctx), 'my_own-topic1')
    assert.equal((await t.app.request('/api/apps/notify')).status, 401)
  } finally { t.cleanup() }
})

test('push: url, headers, priority, 5 s timeout, no retry; failure result; 20 per hour', async () => {
  const t = mk()
  try {
    await t.put({ topic: 'my_own-topic1', server: 'https://ntfy.example' })
    assert.equal(await push(t.ctx, t.main.id, { title: 'Mom emailed', message: 'hi', urgent: true }), 'sent')
    assert.equal(calls[0]!.url, 'https://ntfy.example/my_own-topic1')
    const h = calls[0]!.init.headers as Record<string, string>
    assert.equal(h.Title, 'Mom emailed')
    assert.equal(h.Priority, '4')
    assert.equal(calls[0]!.init.body, 'hi')
    assert.ok(calls[0]!.init.signal instanceof AbortSignal)
    await push(t.ctx, t.main.id, { message: 'plain' })
    assert.equal((calls[1]!.init.headers as Record<string, string>).Priority, undefined)
    reply = () => new Response('no', { status: 500 })
    const n = calls.length
    assert.equal(await push(t.ctx, t.main.id, { message: 'x' }), 'failed')
    assert.equal(calls.length, n + 1) // no retry
    reply = () => { throw new Error('network') }
    assert.equal(await push(t.ctx, t.main.id, { message: 'x' }), 'failed')
    assert.ok(recentErrors().some((r) => r.source === 'notify' && /network/.test(r.msg))) // logged, not just an audit name
    reply = () => new Response('ok')
    for (let i = 0; i < 40; i++) await push(t.ctx, t.main.id, { message: 'x' })
    assert.equal(await push(t.ctx, t.main.id, { message: 'x' }), 'limited')
    assert.equal(await push(t.ctx, 'other-bot', { message: 'x' }), 'sent') // per Bot
    clock.now = () => Date.now() + 2 * 3_600_000
    assert.equal(await push(t.ctx, t.main.id, { message: 'x' }), 'sent')
  } finally { t.cleanup() }
})

test('push: the Notifications switch (budget.ntfy) off means no phone push at all', async () => {
  const t = mk()
  try {
    await t.put({ topic: 'my_own-topic1', server: 'https://ntfy.example' })
    t.ctx.settings.put({ budget: { ntfy: false } }, 'owner')
    assert.equal(await push(t.ctx, t.main.id, { message: 'approve me', urgent: true }), 'off')
    assert.equal(calls.length, 0)
    t.ctx.settings.put({ budget: { ntfy: true } }, 'owner')
    assert.equal(await push(t.ctx, t.main.id, { message: 'approve me' }), 'sent')
    assert.equal(calls.length, 1)
  } finally { t.cleanup() }
})

test('topic never reaches audit, logs or API; purge removes it; tool is not outbound and absent until set up', async () => {
  const t = mk()
  try {
    const snap0 = buildSnapshot(t.ctx, t.main)
    assert.ok(!snap0.defs.some((d) => d.name === 'notify'))
    const topic = ((await (await t.put({})).json()) as { generatedTopic: string }).generatedTopic
    await push(t.ctx, t.main.id, { message: 'x' })
    await t.app.request('/api/apps/notify/test', { method: 'POST', headers: H })
    assert.ok(!JSON.stringify(t.ctx.db.prepare('SELECT * FROM audit').all()).includes(topic))
    assert.ok(!JSON.stringify(t.ctx.db.prepare('SELECT data FROM notify_config').all()).includes(topic)) // sealed at rest
    const snap = buildSnapshot(t.ctx, t.main)
    assert.ok(snap.defs.some((d) => d.name === 'notify'))
    assert.ok(!snap.outbound.has('notify')) // a push to his own phone is not sending as him
    assert.match(t.ctx.plugins.get('notify')!.tools[0]!.description, /headline/)
    await t.ctx.plugins.purgeSource('notify')
    await t.ctx.plugins.get('notify')!.purge!(t.ctx)
    assert.equal(t.ctx.store('notify_config').get('main'), undefined)
    assert.equal(await push(t.ctx, t.main.id, { message: 'x' }), 'unconfigured')
  } finally { t.cleanup() }
})

test('routine_report notify: push on, chat card stays when push fails; held report skips the push', async () => {
  const claude = [[toolUse('r1', 'routine_report', { message: 'Package arrived', notify: true })], [text('ok')], [toolUse('r2', 'routine_report', { message: 'again', notify: true })], [text('ok')], [toolUse('r3', 'routine_report', { message: 'late', notify: true })], [text('ok')]]
  const t = mk(claude)
  try {
    await t.put({ topic: 'my_own-topic1' })
    const pro = t.main.proactivity!
    t.ctx.agents.update(t.main.id, { proactivity: { ...pro, activeHours: null } })
    const r = t.ctx.scheduler.create(t.main.id, { name: 'W', prompt: 'p', trigger: { kind: 'webhook' } })
    await t.ctx.triggers.fireRoutine(r.id)
    assert.equal(calls.length, 1)
    assert.equal((calls[0]!.init.headers as Record<string, string>).Title, t.main.name)
    assert.equal(calls[0]!.init.body, 'Report from W') // E25: headline only, the text stays in the app
    assert.equal(t.ctx.scheduler.get(r.id)!.lastResult?.text, 'Package arrived')
    reply = () => new Response('x', { status: 503 })
    await t.ctx.triggers.fireRoutine(r.id)
    const lr = t.ctx.scheduler.get(r.id)!.lastResult!
    assert.equal(lr.outcome, 'reported')
    assert.equal(lr.text, 'Report saved; phone push failed')
    assert.equal(t.ctx.tx.page(t.main.id).filter((e) => e.body.kind === 'routine_report').length, 2)
    // outside active hours the card is held (digest rules) and the phone stays quiet
    const h = new Date().getUTCHours()
    const pad = (n: number) => String(n % 24).padStart(2, '0')
    t.ctx.agents.update(t.main.id, { proactivity: { ...pro, activeHours: { start: `${pad(h + 2)}:00`, end: `${pad(h + 3)}:00` } } })
    reply = () => new Response('ok')
    const n = calls.length
    await t.ctx.triggers.fireRoutine(r.id)
    assert.equal(calls.length, n)
    const last = t.ctx.tx.page(t.main.id).filter((e) => e.body.kind === 'routine_report').at(-1)!.body as { held?: boolean }
    assert.equal(last.held, true)
    assert.match(t.ctx.scheduler.get(r.id)!.lastResult!.text!, /quiet hours/)
  } finally { t.cleanup() }
})

test('notify tool: sends, and reports a missing setup', async () => {
  const t = mk()
  try {
    const tool = t.ctx.plugins.get('notify')!.tools[0]!
    const c = { ctx: t.ctx, t: { agent: t.main } } as unknown as ToolCtx
    await assert.rejects(tool.run({ message: 'x' }, c), /not set up/)
    await t.put({ topic: 'my_own-topic1' })
    assert.equal(await tool.run({ message: 'Mom emailed' }, c), 'Sent')
    assert.equal(calls.at(-1)!.init.body, 'Mom emailed')
  } finally { t.cleanup() }
})

test('post: Click carries only app links (boathouse://, the previous scheme, and https /open)', async () => {
  for (const [click, want] of [['boathouse://chat/a?entry=e', 'boathouse://chat/a?entry=e'], ['grokbot-clone://x', 'grokbot-clone://x'], ['https://mac.ts.net/open?agent=a&entry=e', 'https://mac.ts.net/open?agent=a&entry=e'], ['https://evil.example', undefined], ['https://mac.ts.net/steal', undefined]] as const) {
    calls = []
    await post('https://ntfy.sh', 'topic', { message: 'x', click })
    assert.equal((calls[0]!.init.headers as Record<string, string>).Click, want)
  }
})

test('post: an image goes up as a PUT with Filename and the text in Message; no image stays a plain POST', async () => {
  const img = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
  await post('https://ntfy.sh', 'topic', { title: 'T', message: 'Type the code é', image: img })
  const { init } = calls[0]!
  const h = init.headers as Record<string, string>
  assert.equal(init.method, 'PUT')
  assert.deepEqual(Buffer.from(init.body as Uint8Array), img)
  assert.equal(h.Filename, 'screen.jpg')
  assert.equal(h.Message, `=?UTF-8?B?${Buffer.from('Type the code é').toString('base64')}?=`)
  calls = []
  await post('https://ntfy.sh', 'topic', { message: 'x' })
  assert.equal(calls[0]!.init.method, 'POST')
  assert.equal(calls[0]!.init.body, 'x')
  assert.equal((calls[0]!.init.headers as Record<string, string>).Filename, undefined)
})

test('push with an id sends a sequence id; clear PUTs <topic>/<seq>/clear and never throws', async () => {
  const t = mk()
  try {
    await t.put({ topic: 'my_own-topic1', server: 'https://ntfy.example' })
    await push(t.ctx, t.main.id, { message: 'hi', id: 'approval:ab-1' })
    assert.equal((calls[0]!.init.headers as Record<string, string>)['X-Sequence-ID'], 'approval_ab-1')
    await clear(t.ctx, 'approval:ab-1')
    assert.equal(calls[1]!.url, 'https://ntfy.example/my_own-topic1/approval_ab-1/clear')
    assert.equal(calls[1]!.init.method, 'PUT')
    await clear(t.ctx, 'approval:ab-1') // second clear: nothing left to do
    await clear(t.ctx, 'never-pushed')
    assert.equal(calls.length, 2)
    for (const bad of [() => { throw new Error('network') }, () => new Response('no', { status: 500 })]) {
      await push(t.ctx, t.main.id, { message: 'hi', id: 'x' })
      reply = bad
      await clear(t.ctx, 'x') // swallowed
      reply = () => new Response('ok')
    }
    const log = JSON.stringify(t.ctx.db.prepare('SELECT * FROM audit').all())
    assert.ok(!log.includes('my_own-topic1'))
  } finally { t.cleanup() }
})

test('inbox retract / read clears the phone push; an unread upsert does not', async () => {
  const t = mk()
  try {
    await t.put({ topic: 'my_own-topic1', server: 'https://ntfy.example' })
    const off = notifyPlugin.start!(t.ctx)
    const item = { id: 'result:e1', pluginId: 'routines', agentId: t.main.id, kind: 'result' as const, title: 'T', summary: 's', actionable: false, href: `chat/${t.main.id}` }
    t.ctx.inbox.publish(item)
    await push(t.ctx, t.main.id, { message: 'hi', id: 'result:e1' })
    calls.length = 0
    t.ctx.inbox.retract('result:e1')
    await new Promise((r) => setTimeout(r, 20))
    assert.deepEqual(calls.map((c) => c.url), ['https://ntfy.example/my_own-topic1/result_e1/clear']) // once: the retract finds nothing left
    off()
  } finally { t.cleanup() }
})

test('approving a Claude Code ask pushes with a stable id, then clears it', async () => {
  const t = mk()
  try {
    await t.put({ topic: 'my_own-topic1', server: 'https://ntfy.example' })
    const off = notifyPlugin.start!(t.ctx)
    const rec = newRec(t.main.id, '/tmp')
    const ctl = new AbortController()
    const p = canUseToolFor(t.ctx, rec)('Bash', { command: 'ls' }, { signal: ctl.signal, toolUseID: 'x' } as never)
    for (let i = 0; i < 100 && !calls.length; i++) await new Promise((r) => setTimeout(r, 10))
    const id = (calls[0]!.init.headers as Record<string, string>)['X-Sequence-ID']!
    assert.match(id, /^approval_/)
    const approvalId = id.slice('approval_'.length)
    assert.equal(t.ctx.approvals.resolve(approvalId, 'allow-once'), true)
    await p
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(calls.at(-1)!.url, `https://ntfy.example/my_own-topic1/${id}/clear`)
    off()
  } finally { t.cleanup() }
})

test('an approval settled before the next tick is never pushed', async () => {
  const t = mk()
  try {
    await t.put({ topic: 'my_own-topic1', server: 'https://ntfy.example' })
    const rec = newRec(t.main.id, '/tmp')
    const ctl = new AbortController()
    ctl.abort() // the gate settles the ask in the same tick it is raised
    const p = canUseToolFor(t.ctx, rec)('Bash', { command: 'ls' }, { signal: ctl.signal, toolUseID: 'x' } as never)
    await p
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(calls.length, 0)
  } finally { t.cleanup() }
})

test('post redacts secrets and home paths from title and message', async () => {
  await post('https://ntfy.sh', 'topic', { title: 'key sk-abcdefghijklmnopqrstuvwxyz12', message: 'failed at /Users/alice/x with sk-abcdefghijklmnopqrstuvwxyz12' })
  const h = calls[0]!.init.headers as Record<string, string>
  assert.ok(!h.Title!.includes('sk-abcdefgh'))
  const body = String(calls[0]!.init.body)
  assert.ok(!body.includes('sk-abcdefgh') && !body.includes('/Users/alice'))
})

test('E13: notify is gated on tainted turns but is not a send', async () => {
  const { default: notify } = await import('./plugins/notify/index.js')
  const { skipFloor } = await import('./feel.js')
  assert.equal(notify.tools[0].gateWhenTainted, true)
  assert.equal(notify.outbound?.length, 0)
  assert.equal(skipFloor('notify', { message: 'Mom emailed' }), undefined)
})
