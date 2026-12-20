import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createApp } from '../../http.js'
import { DEFAULT_APPROVAL_MODES } from '@boathouse/protocol'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import boathouseBrowser from './index.js'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })
const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }

function mk() {
  const phone: PluginManifest = { id: 'fakephone', name: 'P', icon: 'x', version: '1', description: 'x', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true, principal: (_c, t) => (t === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined) }
  const m = makeCtx(new FakeClaude([]), undefined, [boathouseBrowser, phone])
  cleanups.push(m.cleanup)
  const bot = m.ctx.agents.ensureMain()
  const app = createApp(m.ctx, 'tok')
  const ask = (body: unknown, headers: Record<string, string> = H, signal?: AbortSignal) => app.request('/api/boathouse-browser/permission', { method: 'POST', headers, body: JSON.stringify(body), signal })
  const cards = () => m.ctx.tx.page(bot.id).filter((e) => e.body.kind === 'approval').map((e) => e.body as unknown as { approvalId: string; actionHash: string; status: string; title: string; surface: string; remember?: string; grant?: boolean })
  const settle = (r: 'allow-once' | 'deny' | 'always') => { const c = cards().find((x) => x.status === 'pending')!; return m.ctx.approvals.resolve(c.approvalId, r, undefined, undefined, c.actionHash) }
  return { ...m, bot, ask, cards, settle, app }
}
const body = (bot: { id: string }, o: Record<string, unknown> = {}) => ({ agentId: bot.id, origin: 'https://meet.example', kinds: ['camera', 'microphone'], ...o })

test('allow-once raises a card in the Bot chat and answers allow; the card names the Bot, the origin and both devices', async () => {
  const t = mk()
  const p = t.ask(body(t.bot))
  await waitFor(() => t.cards().some((c) => c.status === 'pending'))
  const c = t.cards()[0]!
  assert.equal(c.surface, 'browser')
  assert.equal(c.title, `${t.bot.name} wants to use your camera and microphone on https://meet.example`)
  assert.equal(c.remember, undefined)
  assert.equal(c.grant, undefined) // no Always allow: nothing is remembered for a Bot
  t.settle('allow-once')
  const r = await p
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), { allow: true })
  assert.equal(t.cards()[0]!.status, 'approved')
})

test('deny answers allow:false', async () => {
  const t = mk()
  const p = t.ask(body(t.bot, { kinds: ['geolocation'] }))
  await waitFor(() => t.cards().some((c) => c.status === 'pending'))
  assert.match(t.cards()[0]!.title, /wants to use your location on https:\/\/meet\.example$/)
  t.settle('deny')
  assert.deepEqual(await (await p).json(), { allow: false })
})

test('Always is refused: the owner cannot turn a permission into a standing allow', async () => {
  const t = mk()
  const p = t.ask(body(t.bot))
  await waitFor(() => t.cards().some((c) => c.status === 'pending'))
  assert.throws(() => t.settle('always'), /cannot be always-allowed/)
  t.settle('deny')
  await p
})

test('an always-allow browser mode does not waive the card; the Bot\'s Skip does', async () => {
  const t = mk()
  t.ctx.settings.put({ approvalModes: { ...DEFAULT_APPROVAL_MODES, browser: 'always-allow' } }, 'owner')
  const p = t.ask(body(t.bot))
  await waitFor(() => t.cards().some((c) => c.status === 'pending'))
  t.settle('deny')
  assert.deepEqual(await (await p).json(), { allow: false })
  t.ctx.agents.update(t.bot.id, { skipPermissions: true })
  assert.deepEqual(await (await t.ask(body(t.bot))).json(), { allow: true })
})

test('a blocked browser surface denies without a card', async () => {
  const t = mk()
  t.ctx.settings.put({ approvalModes: { ...DEFAULT_APPROVAL_MODES, browser: 'blocked' } }, 'owner')
  assert.deepEqual(await (await t.ask(body(t.bot))).json(), { allow: false })
  assert.equal(t.cards().length, 0)
})

test('the desktop going away (aborted request) cancels the card and denies', async () => {
  const t = mk()
  const ac = new AbortController()
  const p = Promise.resolve(t.ask(body(t.bot), H, ac.signal)).then((r) => r.json(), () => ({ allow: false }))
  await waitFor(() => t.cards().some((c) => c.status === 'pending'))
  ac.abort()
  assert.deepEqual(await p, { allow: false })
  await waitFor(() => t.cards()[0]!.status !== 'pending')
  assert.notEqual(t.cards()[0]!.status, 'approved')
})

test('validation: owner token only, known Bot, only camera/microphone/geolocation, a bare http(s) origin', async () => {
  const t = mk()
  assert.equal((await t.ask(body(t.bot), { 'content-type': 'application/json' })).status, 401)
  assert.equal((await t.ask(body({ id: 'nobody' }))).status, 404)
  for (const o of [{ kinds: ['notifications'] }, { kinds: ['clipboard-read'] }, { kinds: [] }, { origin: 'https://a.example/path' }, { origin: 'ftp://a.example' }, { origin: 'https://u:p@a.example' }, { origin: 'javascript:1' }]) assert.equal((await t.ask(body(t.bot, o))).status, 400, JSON.stringify(o))
  assert.equal(t.cards().length, 0)
})

test('a paired-device token cannot raise a permission card', async () => {
  const t = mk()
  const r = await t.ask(body(t.bot), { authorization: 'Bearer dev-token', 'content-type': 'application/json' })
  assert.equal(r.status, 403)
  assert.equal(t.cards().length, 0)
})

test('one card at a time per Bot: a second request while one is pending is denied without a card', async () => {
  const t = mk()
  const p1 = t.ask(body(t.bot))
  await waitFor(() => t.cards().some((c) => c.status === 'pending'))
  assert.deepEqual(await (await t.ask(body(t.bot, { kinds: ['geolocation'] }))).json(), { allow: false })
  assert.equal(t.cards().length, 1)
  t.settle('allow-once')
  assert.deepEqual(await (await p1).json(), { allow: true })
})

test('after three denials for a Bot and origin no more cards are raised for it (another origin still asks)', async () => {
  const t = mk()
  for (let i = 0; i < 3; i++) {
    const p = t.ask(body(t.bot))
    await waitFor(() => t.cards().filter((c) => c.status === 'pending').length === 1)
    t.settle('deny')
    await p
  }
  const n = t.cards().length
  assert.deepEqual(await (await t.ask(body(t.bot))).json(), { allow: false })
  assert.equal(t.cards().length, n)
  const p = t.ask(body(t.bot, { origin: 'https://other.example' }))
  await waitFor(() => t.cards().length === n + 1)
  t.settle('deny')
  await p
})

test('a download asks one card per file naming file, site and size; save answers allow, and a third waiting card is refused', async () => {
  const t = mk()
  const dl = (n: string) => t.app.request('/api/boathouse-browser/download', { method: 'POST', headers: H, body: JSON.stringify({ agentId: t.bot.id, name: n, host: 'files.example', size: 3 * 1024 ** 2 }) })
  const p = dl('report.pdf'); const q = dl('b.zip')
  await waitFor(() => t.cards().filter((c) => c.status === 'pending').length === 2)
  const c = t.cards()[0]!
  assert.equal(c.title, `${t.bot.name} wants to save "report.pdf" from files.example`)
  assert.deepEqual(await (await dl('c.zip')).json(), { allow: false })
  t.settle('allow-once'); t.settle('deny')
  const out = [await (await p).json(), await (await q).json()] as { allow: boolean }[]
  assert.deepEqual(out.map((o) => o.allow).sort(), [false, true])
})
