import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { brokerFor } from './broker.js'
import { FakeExt, FakeWeb, mkChrome } from './fake-ext.js'
import { browsingFor, HELD, RING, stepText } from './browsing.js'
import { act, prepareChrome } from './tool.js'
import chromectl from './index.js'

const web = () => new FakeWeb({ 'https://shop.example/': { title: 'Shop', text: 'hi', els: [{ ref: 'e1', role: 'button', name: 'Add to <b>cart</b>\n now' }] } })
const tick = (ms = 400) => new Promise((r) => setTimeout(r, ms))
const frames = (ext: { sent: unknown[] }) => ext.sent as unknown as Record<string, unknown>[]

test('stepText: plain words, page data bounded and flattened', () => {
  assert.equal(stepText('navigate', { url: 'https://Runblog.example/guides/x' }), 'Opened runblog.example')
  assert.equal(stepText('navigate', { url: 'nonsense' }), 'Opened a page')
  assert.equal(stepText('read_page', { _site: 'runblog.example' }), 'Reading runblog.example')
  assert.equal(stepText('get_text', {}), 'Reading the page')
  assert.equal(stepText('click', { _target: 'Book  appointment\n<script>x</script>' }), 'Clicked Book appointment x')
  assert.equal(stepText('click', {}), 'Clicked a button')
  assert.ok(stepText('click', { _target: 'x'.repeat(500) }).length <= 'Clicked '.length + 60)
  assert.equal(stepText('handoff', {}), 'Waiting for you to finish signing in')
  for (const a of ['type', 'key', 'scroll', 'screenshot', 'tab_new', 'tab_close', 'tab_switch', 'tabs_list']) assert.ok(stepText(a, {}).length > 3)
  assert.equal(stepText('rm -rf', {}), 'Working in Chrome') // unknown action text never echoed
})

test('steps: current -> done, error on failure, ring of 8, nothing without an agentId', async () => {
  const w = web()
  const { ctx, main } = await mkChrome(w)
  const run = async (input: Record<string, unknown>, agentId = main.id) => { const i = await prepareChrome(ctx, input, undefined, undefined, { source: 'user', agentId }); return act(ctx, i, { agentId }) }
  await run({ action: 'navigate', url: 'https://shop.example/' })
  let s = browsingFor(ctx).snapshot()[main.id]!
  assert.deepEqual(s.steps.map((x) => [x.text, x.state]), [['Opened shop.example', 'done']])
  await assert.rejects(run({ action: 'click', ref: 'nope' }))
  s = browsingFor(ctx).snapshot()[main.id]!
  assert.deepEqual(s.steps.map((x) => x.state), ['done', 'error'])
  for (let i = 0; i < 12; i++) await run({ action: 'read_page' })
  s = browsingFor(ctx).snapshot()[main.id]!
  assert.equal(s.steps.length, RING)
  assert.equal(s.steps.at(-1)!.text, 'Reading shop.example')
  const before = JSON.stringify(browsingFor(ctx).snapshot())
  await act(ctx, await prepareChrome(ctx, { action: 'read_page' }), {}) // MCP path: no agent
  assert.equal(JSON.stringify(browsingFor(ctx).snapshot()), before)
})

test('click step carries the control label from the page', async () => {
  const { ctx, main } = await mkChrome(web())
  const nav = await prepareChrome(ctx, { action: 'navigate', url: 'https://shop.example/' }, undefined, undefined, { agentId: main.id })
  await act(ctx, nav, { agentId: main.id })
  const c = await prepareChrome(ctx, { action: 'click', ref: 'e1', _target: 'model supplied' }, undefined, undefined, { agentId: main.id })
  assert.equal(c._target, 'Add to <b>cart</b>\n now') // the page's label, never the model's
  await act(ctx, c, { agentId: main.id })
  assert.equal(browsingFor(ctx).snapshot()[main.id]!.steps.at(-1)!.text, 'Clicked Add to cart now')
})

test('take over: held Bot is refused (no extension traffic), others are not, hand back restores, Stop all clears', async () => {
  const w = web()
  const { ctx, ext, main } = await mkChrome(w)
  const other = ctx.agents.create({ name: 'Other', emoji: '🙂' })
  const click = (agentId: string) => prepareChrome(ctx, { action: 'navigate', url: 'https://shop.example/' }, undefined, undefined, { agentId })
  browsingFor(ctx).setHeld(main.id, true)
  const n = ext.sent.length
  await assert.rejects(click(main.id), new RegExp(HELD.slice(0, 20)))
  await assert.rejects(act(ctx, { action: 'navigate', url: 'https://shop.example/' }, { agentId: main.id }), /wheel/)
  assert.equal(ext.sent.length, n)
  await click(other.id) // another Bot is unaffected
  browsingFor(ctx).setHeld(main.id, false)
  await click(main.id)
  browsingFor(ctx).setHeld(other.id, true)
  await chromectl.halt!(ctx)
  assert.equal(browsingFor(ctx).isHeld(other.id), false)
})

test('broker: hello.browsing gets a frame at once; one that did not ask gets none until browsing:get', async () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(m.ctx, 'tok')
    const token = ((await (await app.request('/api/capture/token', { method: 'POST', headers: { authorization: 'Bearer tok' } })).json()) as { token: string }).token
    const ext = new FakeExt()
    brokerFor(m.ctx).attach(ext)
    ext.say({ type: 'hello', token, browsing: true })
    assert.deepEqual(frames(ext).find((f) => f.type === 'browsing'), { type: 'browsing', bots: {} })
  } finally { m.cleanup() }
})

test('broker: quiet without a subscription; then frames coalesce, browsing:get, takeover:set validation', async () => {
  const { ctx, ext, main } = await mkChrome(web())
  browsingFor(ctx).setHeld(main.id, true); browsingFor(ctx).setHeld(main.id, false)
  await tick()
  assert.equal(frames(ext).some((f) => f.type === 'browsing'), false)
  ext.say({ type: 'browsing:get', id: 'g0' }) // subscribes
  await tick(10)
  ext.sent.length = 0
  const end1 = browsingFor(ctx).begin(main.id, 'one'); end1('done')
  browsingFor(ctx).begin(main.id, 'two')
  await tick()
  const f = frames(ext).filter((x) => x.type === 'browsing')
  assert.equal(f.length, 1) // coalesced
  const bots = f[0]!.bots as Record<string, { held: boolean; steps: { text: string; state: string }[] }>
  assert.deepEqual(bots[main.id]!.steps.map((s) => [s.text, s.state]), [['one', 'done'], ['two', 'current']])
  const ask = async (m: Record<string, unknown>) => { const replies: any[] = []; const orig = ext.send.bind(ext); ext.send = (d: string) => { replies.push(JSON.parse(d)); orig(d) }; ext.say({ id: 'q1', ...m }); await tick(10); ext.send = orig; return replies.find((r) => r.id === 'q1') }
  assert.equal((await ask({ type: 'browsing:get' })).result[main.id].steps.length, 2)
  assert.deepEqual(await ask({ type: 'takeover:set', agentId: main.id, on: true }), { id: 'q1', ok: true, result: { held: true } })
  assert.equal(browsingFor(ctx).isHeld(main.id), true)
  await tick()
  assert.equal(((frames(ext).filter((x) => x.type === 'browsing').at(-1)!.bots as any)[main.id]).held, true)
  for (const bad of [{ agentId: 'nope', on: true }, { agentId: 5, on: true }, { agentId: main.id, on: 'yes' }, { agentId: 'x'.repeat(65), on: true }]) assert.equal((await ask({ type: 'takeover:set', ...bad })).ok, false)
  assert.deepEqual(await ask({ type: 'takeover:set', agentId: main.id, on: false }), { id: 'q1', ok: true, result: { held: false } })
})
