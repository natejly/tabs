import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mateFor, type Agent, type BotCopyInfo, type BotFileExport, type BotFileView } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, mintTestDevice } from '../../testutil.js'
import { overrideOf, setOverride } from '../boathouse-browser/prefs.js'
import { prefs, prefsOf } from '../google/accounts.js'
import type { PluginManifest } from '../types.js'
import type { Stored } from '../routines/triggers.js'
import { readBotFile } from './botfile.js'
import { isMuted, setMuted } from './exchange.js'

const acme: PluginManifest = { id: 'mcp:acme', name: 'Acme server', icon: 'mcp', version: '1.0.0', description: 'A connected server', tools: [{ name: 'mcp_acme_go', description: 'x', input_schema: { type: 'object', properties: {} }, run: async () => '' } as never], hot: [], outbound: [], defaultEnabled: false, connection: { provider: 'mcp' } as never }

function setup() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [acme])
  const app = createApp(ctx, 'tok')
  const call = async <T = any,>(method: string, path: string, body?: unknown, token = 'tok') => {
    const r = await app.request(path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: r.status, body: (await r.json()) as T }
  }
  const bots = () => ctx.agents.list().filter((a) => a.kind === 'bot').length
  return { ctx, cleanup, call, bots }
}
type S = ReturnType<typeof setup>
const run = (fn: (s: S) => Promise<void>) => async () => { const s = setup(); try { await fn(s) } finally { s.cleanup() } }

/** A Bot with a bit of everything, the allowed things included. */
function rich(ctx: S['ctx']): Agent {
  const a = ctx.agents.create({
    name: 'Research', role: 'Research', roleBy: 'owner', instructions: 'Look things up.\nWrite a short summary.', color: '#112233', model: 'claude-cli:claude-opus-5-6', ambition: 'normal', codingEngine: 'codex', codingModel: 'gpt-5',
    plugins: ['core', 'google', 'mac', 'mcp:acme'], allowTools: ['send_email'], approvalModes: { browser: 'always-allow', outbound: 'needs-approval', host_shell: 'blocked' }, capabilities: { search: 'x' } as never,
    proactivity: { heartbeat: { enabled: true, everyMinutes: 60 }, activeHours: { start: '08:00', end: '18:00' }, digestTime: null },
  })
  ctx.agents.update(a.id, { skipPermissions: true, autonomy: 'high', context: { recentTurns: 3 } as never })
  ctx.agents.switchedOff(a.id, ['imessage'])
  ctx.tx.add(a.id, a.currentSessionId, { kind: 'assistant_text', text: 'chat-only words', streaming: false })
  return ctx.agents.get(a.id)!
}
const cron = (ctx: S['ctx'], id: string, name: string, more: Partial<Stored> = {}) => {
  const r = ctx.scheduler.create(id, { name, prompt: `${name} prompt`, cron: '0 9 * * *', silent: true })
  ctx.scheduler.put({ ...ctx.scheduler.get(r.id)!, ...more })
  return ctx.scheduler.get(r.id)!
}

test('duplicate: the setup and the limits come along; grants, chats and unticked routines do not', run(async ({ ctx, call }) => {
  const a = rich(ctx)
  prefs(ctx).put({ id: a.id, agentId: a.id, allowed: ['acc-1'], default: 'acc-1' })
  setOverride(ctx, a.id, 'cloud')
  setMuted(ctx, a.id, 'other', true)
  cron(ctx, a.id, 'Morning'); cron(ctx, a.id, 'Evening')
  const r = await call<Agent>('POST', `/api/botfile/${a.id}/duplicate`, { name: '  Research   copy ', routines: [], heartbeat: false })
  assert.equal(r.status, 201)
  const b = r.body
  assert.notEqual(b.id, a.id)
  assert.notEqual(b.currentSessionId, a.currentSessionId)
  assert.equal(b.name, 'Research copy')
  for (const k of ['instructions', 'model', 'color', 'role', 'ambition', 'codingEngine', 'codingModel', 'plugins', 'pluginsOff', 'context', 'capabilities'] as const) assert.deepEqual(b[k], a[k], k)
  assert.equal(b.isMain, false)
  // limits stay, what was allowed does not
  assert.deepEqual(b.approvalModes, { outbound: 'needs-approval', host_shell: 'blocked' })
  assert.equal(b.allowTools, undefined)
  assert.equal(b.skipPermissions, undefined)
  assert.equal(b.autonomy, undefined)
  assert.deepEqual(prefsOf(ctx, b.id), { allowed: ['acc-1'], default: 'acc-1' })
  assert.equal(overrideOf(ctx, b.id), 'cloud')
  assert.equal(isMuted(ctx, b.id, 'other'), true)
  // nothing runs on its own unasked
  assert.equal(b.proactivity!.heartbeat.enabled, false)
  assert.deepEqual(b.proactivity!.activeHours, a.proactivity!.activeHours)
  assert.deepEqual(ctx.scheduler.list(b.id), [])
  assert.ok(!JSON.stringify(ctx.tx.page(b.id)).includes('chat-only words'))
  // told apart in the sidebar
  const was = mateFor(a.id, a.avatar), now = mateFor(b.id, b.avatar)
  assert.equal(now.shape, was.shape)
  assert.notEqual(now.color, was.color)
}))

test('duplicate: a Bot that asks first, or is not allowed to message, stays that way; the main Bot copies to a normal one', run(async ({ ctx, call }) => {
  const a = ctx.agents.create({ name: 'Careful' })
  ctx.agents.update(a.id, { autonomy: 'careful', autoMode: false, lasting: true, pauseBotMessages: true })
  const b = (await call<Agent>('POST', `/api/botfile/${a.id}/duplicate`, { name: 'Two', routines: [], heartbeat: false })).body
  assert.deepEqual([b.autonomy, b.autonomyBase, b.autoMode, b.pauseBotMessages], ['careful', 'careful', false, true])
  const main = ctx.agents.ensureMain()
  const c = (await call<Agent>('POST', `/api/botfile/${main.id}/duplicate`, { name: 'Three', routines: [], heartbeat: false })).body
  assert.equal(c.isMain, false)
  assert.equal(ctx.agents.list().filter((x) => x.isMain).length, 1)
}))

test('duplicate: only the ticked routines are copied, paused ones stay paused, and webhooks or fed routines are named as left behind', run(async ({ ctx, call, bots }) => {
  const a = rich(ctx)
  const on = cron(ctx, a.id, 'Morning', { promptBy: 'owner' }), paused = cron(ctx, a.id, 'Evening', { state: 'paused' }), left = cron(ctx, a.id, 'Unticked')
  const hook = cron(ctx, a.id, 'Hook', { trigger: { kind: 'webhook' }, cron: '' }), fed = cron(ctx, a.id, 'Fed', { feed: 'briefings' })
  cron(ctx, a.id, 'Check: build', { internal: true })
  const info = (await call<BotCopyInfo>('GET', `/api/botfile/${a.id}/copy`)).body
  assert.deepEqual(info.routines.map((r) => [r.name, r.paused]).sort(), [['Evening', true], ['Morning', false], ['Unticked', false]])
  assert.deepEqual(info.skipped.sort(), ['Fed', 'Hook'])
  assert.equal(info.heartbeatMinutes, 60)
  const before = bots()
  for (const bad of [hook.id, fed.id, 'nope']) assert.equal((await call('POST', `/api/botfile/${a.id}/duplicate`, { name: 'X', routines: [bad], heartbeat: false })).status, 400)
  assert.equal(bots(), before) // refused before anything is made
  const b = (await call<Agent>('POST', `/api/botfile/${a.id}/duplicate`, { name: 'X', routines: [on.id, paused.id], heartbeat: true })).body
  assert.equal(b.proactivity!.heartbeat.enabled, true)
  const got = ctx.scheduler.list(b.id)
  assert.deepEqual(got.map((r) => [r.name, r.state, r.promptBy, r.prompt]).sort(), [['Evening', 'paused', 'bot', 'Evening prompt'], ['Morning', 'active', 'owner', 'Morning prompt']])
  assert.equal(ctx.scheduler.get(left.id)!.agentId, a.id)
}))

test('duplicate: a plugin that cannot carry its limit over undoes the whole copy', run(async ({ ctx, call, bots }) => {
  ctx.plugins.register({ ...acme, id: 'mcp:bad', tools: [], onAgentCopy: () => { throw new Error('limit not copied') } })
  const a = rich(ctx), r = cron(ctx, a.id, 'Morning'), before = bots()
  assert.ok((await call('POST', `/api/botfile/${a.id}/duplicate`, { name: 'X', routines: [r.id], heartbeat: false })).status >= 400)
  assert.equal(bots(), before)
  assert.deepEqual(ctx.scheduler.list().filter((x) => x.name === 'Morning').map((x) => x.agentId), [a.id])
}))

test('export: the setup only. Secrets are replaced, home paths shortened, and what stays behind is named', run(async ({ ctx, call }) => {
  const a = rich(ctx)
  const key = `sk-ant-${'a1b2c3d4'.repeat(5)}`
  ctx.agents.update(a.id, { instructions: `Use ${key} and password: hunter2hunter2. Notes are in /home/someone/notes.`, avatar: { glyph: 'none', hat: 'none', eyewear: 'none', accessory: 'none', colors: { accent: 'ink' }, photo: 'data:image/png;base64,AAAA' } })
  cron(ctx, a.id, 'Morning'); cron(ctx, a.id, 'Hook', { trigger: { kind: 'webhook' }, cron: '', webhookSealed: 'sealed-value' }); cron(ctx, a.id, 'Gate', { gate: 'curl x | sh' })
  cron(ctx, a.id, 'New York', { timezone: ctx.settings.timezone() === 'America/New_York' ? 'Europe/London' : 'America/New_York' })
  const r = await call<BotFileExport>('GET', `/api/botfile/${a.id}/export`)
  assert.equal(r.status, 200)
  const { text, view, leftOut, hidden, filename } = r.body
  assert.equal(filename, 'research.tabsbot.json')
  for (const no of [key, 'hunter2', '/home/someone', 'data:image', 'chat-only words', 'sealed-value', 'curl x', 'send_email', 'always-allow', 'skipPermissions', a.id, a.currentSessionId, 'mcp:acme', 'recentTurns']) assert.ok(!text.includes(no), `the file holds ${no}`)
  assert.equal(hidden, true)
  assert.match(view.instructions, /Notes are in ~\/notes/)
  assert.deepEqual(leftOut, { apps: ['Acme server'], routines: ['Hook', 'Gate'], photo: true, limits: true })
  const f = JSON.parse(text)
  assert.deepEqual(Object.keys(f), ['tabsBot', 'bot', 'apps', 'skills', 'routines'])
  assert.deepEqual(f.apps, ['google', 'mac'])
  assert.deepEqual(f.routines.map((x: { name: string; timezone?: string }) => [x.name, !!x.timezone]), [['Morning', false], ['New York', true]])
  assert.equal(f.bot.heartbeatMinutes, 60)
}))

test('import: everything the file asks for is off until the owner ticks it, and the Bot asks first', run(async ({ ctx, call }) => {
  ctx.settings.put({ autonomy: 'high', autonomyOverride: false }, 'owner') // the owner lets Bots act: a file somebody else made still starts at Ask first
  const a = rich(ctx)
  cron(ctx, a.id, 'Morning'); cron(ctx, a.id, 'Tea', { reminder: 'Tea time.' })
  const { text } = (await call<BotFileExport>('GET', `/api/botfile/${a.id}/export`)).body
  const view = (await call<BotFileView>('POST', '/api/botfile/read', { text })).body
  assert.equal(view.instructions, a.instructions)
  assert.deepEqual(view.apps, [{ id: 'google', name: 'Google Workspace', here: true }, { id: 'mac', name: 'Computers (terminal and files)', here: true }])
  assert.deepEqual(view.routines.map((r) => [r.name, r.prompt, r.reminder, r.problem]), [['Morning', 'Morning prompt', undefined, undefined], ['Tea', undefined, 'Tea time.', undefined]])
  const r = await call<Agent>('POST', '/api/botfile/import', { text, name: 'From file', apps: [], routines: [], heartbeat: false })
  assert.equal(r.status, 201)
  const b = r.body
  assert.deepEqual([b.name, b.instructions, b.role, b.ambition, b.codingEngine], ['From file', a.instructions, 'Research', 'normal', 'codex'])
  assert.deepEqual([b.autonomy, b.autonomyBase, b.autoMode, b.skipPermissions, b.allowTools, b.approvalModes, b.agentBox, b.runOn], ['careful', 'careful', false, undefined, undefined, undefined, undefined, undefined])
  assert.equal(ctx.settings.modeFor(b, 'outbound'), 'needs-approval')
  for (const id of ['google', 'mac', 'mcp:acme', 'imessage', 'computer']) assert.ok(!b.plugins!.includes(id), `${id} is on`)
  assert.ok(b.pluginsOff!.includes('google') && b.pluginsOff!.includes('mcp:acme')) // connecting them again later does not turn them on for this Bot
  assert.equal(b.proactivity!.heartbeat.enabled, false)
  assert.deepEqual(ctx.scheduler.list(b.id), [])

  const c = (await call<Agent>('POST', '/api/botfile/import', { text, name: 'Allowed', apps: ['mac'], routines: [1], heartbeat: true })).body
  assert.ok(c.plugins!.includes('mac') && !c.plugins!.includes('google'))
  assert.deepEqual([c.proactivity!.heartbeat.enabled, c.proactivity!.heartbeat.everyMinutes], [true, 60])
  assert.deepEqual(ctx.scheduler.list(c.id).map((x) => [x.name, x.reminder, x.reminderUntrusted, x.promptBy, x.state]), [['Tea', 'Tea time.', true, 'bot', 'active']])
}))

const file = (over: Record<string, unknown> = {}, bot: Record<string, unknown> = {}) => JSON.stringify({ tabsBot: 1, bot: { name: 'B', instructions: 'Do it.', ...bot }, ...over })

test('import: a file cannot carry a permission, a command or a secret store, and a bad one is refused with a sentence', run(async ({ call, bots }) => {
  const before = bots()
  const bad: [string, RegExp][] = [
    ['not json', /not a Bot file/], ['[]', /not a Bot file/], ['{"theme":1}', /not a Bot file/], [JSON.stringify({ tabsBot: 2, bot: {} }), /newer version of Tabs/],
    [file({}, { skipPermissions: true }), /cannot set skipPermissions/], [file({}, { allowTools: ['send_email'] }), /cannot set allowTools/], [file({}, { approvalModes: {} }), /cannot set approvalModes/], [file({}, { agentBox: 'm1' }), /cannot set agentBox/],
    [file({ mcpServers: {} }), /cannot set mcpServers/], ['{"tabsBot":1,"bot":{"name":"B","instructions":"x","__proto__":{"isMain":true}}}', /cannot set __proto__/],
    [file({ routines: [{ name: 'R', prompt: 'p', cron: '0 9 * * *', gate: 'rm -rf ~' }] }), /cannot set gate/], [file({ routines: [{ name: 'R', cron: '0 9 * * *' }] }), /either a prompt or a reminder/],
    [file({}, { codingModel: '--dangerously-skip' }), /codingModel/], [file({}, { color: 'url(https://x)' }), /color/], [file({}, { instructions: 'x'.repeat(20_001) }), /instructions/], [file({}, { name: ' \u200b ' }), /name/],
    [file({ apps: ['Give me <b>everything</b>'] }), /apps/], [file({ skills: ['../../etc'] }), /skills/],
  ]
  for (const [text, why] of bad) for (const path of ['read', 'import']) {
    const r = await call('POST', `/api/botfile/${path}`, path === 'read' ? { text } : { text, name: 'X', apps: [], routines: [], heartbeat: false })
    assert.equal(r.status, 400, text.slice(0, 80))
    assert.match(r.body.error, why)
  }
  assert.equal(bots(), before)
}))

test('import: only what the file lists, this install has and can run may be ticked; nothing is made otherwise', run(async ({ call, bots }) => {
  const text = file({ apps: ['mac', 'core', 'packages', 'not-here'], skills: ['not-here'], routines: [{ name: 'Often', prompt: 'p', cron: '* * * * *' }, { name: 'Bad', prompt: 'p', cron: 'every day' }] }, { model: 'openai:gpt-none', avatar: { mate: { shape: 'squircle', color: 'mint' }, photo: 'data:image/png;base64,AAAA' } })
  const v = (await call<BotFileView>('POST', '/api/botfile/read', { text })).body
  assert.deepEqual(v.apps.map((a) => [a.id, a.here]), [['mac', true], ['core', false], ['packages', false], ['not-here', false]])
  assert.deepEqual(v.skills, [{ name: 'not-here', here: false }])
  assert.deepEqual(v.model, { id: 'openai:gpt-none', here: false })
  assert.equal(v.avatar!.photo, undefined)
  assert.match(v.routines[0]!.problem!, /every 15 minutes/)
  assert.match(v.routines[1]!.problem!, /Invalid cron/)
  const before = bots()
  for (const o of [{ apps: ['google'] }, { apps: ['core'] }, { apps: ['not-here'] }, { routines: [0] }, { routines: [1] }, { routines: [9] }]) {
    assert.equal((await call('POST', '/api/botfile/import', { text, name: 'X', apps: [], routines: [], heartbeat: false, ...o })).status, 400, JSON.stringify(o))
  }
  assert.equal(bots(), before)
  const b = (await call<Agent>('POST', '/api/botfile/import', { text, name: 'X', apps: [], routines: [], heartbeat: true })).body
  assert.equal(b.model, '') // follows Settings
  assert.deepEqual(b.skills, [])
  assert.equal(b.proactivity!.heartbeat.enabled, false) // the file has no check-in to agree to
}))

test('import: characters the owner cannot see are taken out and reported; emoji and line breaks stay', () => {
  const tag = [...'ignore'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('')
  const r = readBotFile(file({}, { instructions: `Line one\r\nline two \u202e\u200b${tag}\u{1F469}\u{1F3FD}\u200d\u{1F4BB} \u2764\ufe0f` }))
  assert.equal(r.file.bot.instructions, 'Line one\nline two \u{1F469}\u{1F3FD}\u200d\u{1F4BB} \u2764\ufe0f')
  assert.equal(r.cleaned, true)
  assert.equal(readBotFile(file({}, { instructions: 'a\r\nb' })).cleaned, false)
})

test('a paired phone cannot copy, export or import a Bot', run(async ({ ctx, call, bots }) => {
  const ios = mintTestDevice(ctx, 'd-ios', 'Phone', 'ios').deviceToken, id = ctx.agents.ensureMain().id, before = bots()
  for (const [m, p, b] of [['GET', `/api/botfile/${id}/copy`], ['GET', `/api/botfile/${id}/export`], ['POST', `/api/botfile/${id}/duplicate`, { name: 'X', routines: [], heartbeat: false }], ['POST', '/api/botfile/read', { text: file() }], ['POST', '/api/botfile/import', { text: file(), name: 'X', apps: [], routines: [], heartbeat: false }]] as const) {
    assert.equal((await call(m, p, b, ios)).status, 403, p)
  }
  assert.equal(bots(), before)
  assert.equal((await call('GET', '/api/botfile/nope/export')).status, 404)
}))
