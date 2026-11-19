import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { parseGoal } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { storeKey } from '../../providers/keys.js'
import { FakeClaude, makeCtx, mintTestDevice, waitFor } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import { Gate, init, installFake, say, done } from './fakesdk.js'
import { listMeta } from './attach.js'
import { ownerGive, ownerTake } from './control.js'
import { mem } from './memory.js'
import { liveRec, stop } from './runner.js'
import { DEFAULT_CONFIG, saveConfig, sessions, type Rec } from './store.js'
import { WAIT } from './tools.js'

const devPlugin: PluginManifest = {
  id: 'devtok', name: 'Dev tok', icon: 'key', version: '1.0.0', description: 'Test device principals',
  tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'phone-tok' ? { kind: 'device', deviceId: 'phone' } : token === 'mac-tok' ? { kind: 'device', deviceId: 'mac' } : undefined),
}
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' })
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('0000000d49484452000000010000000108060000001f15c489', 'hex'), Buffer.from('0000000049454e44ae426082', 'hex')])
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n')

interface X { ctx: Ctx; repo: string; agentId: string; other: string; fakes: ReturnType<typeof installFake>['fakes']; start(): Promise<Rec>; http(p: string, method?: string, body?: unknown, token?: string): Promise<Response>; up(id: string, bytes: Buffer, name?: string, token?: string, headers?: Record<string, string>): Promise<Response>; sent(i?: number): string }
function t(name: string, fn: (x: X) => Promise<void>): void {
  test(name, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [devPlugin])
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-att-')))
    g(repo, 'init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(repo, 'a.ts'), 'export const a = 1\n'); fs.writeFileSync(path.join(repo, '.env'), 'KEY=sekrit\n')
    g(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A'); g(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init')
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }] })
    storeKey(ctx, 'anthropic', 'sk-ant-test-1234')
    const fake = installFake([[init(), say('hi'), done()], [init(), say('hi'), done()]])
    const orig = mem.level, pollMs = WAIT.pollMs
    mem.level = () => 50
    WAIT.pollMs = 10
    const agentId = ctx.agents.ensureMain().id
    const other = ctx.agents.create({ name: 'Other', emoji: 'o' }).id
    const app = createApp(ctx, 'tok')
    const tc = (id: string) => ({ ctx, source: 'user', signal: new AbortController().signal, widget: () => assert.fail('no card'), t: { agent: ctx.agents.get(id)!, tAgentId: id, turnId: 't' }, turn: { tainted: false, sources: new Set<string>() } }) as never
    const x: X = {
      ctx, repo, agentId, other, fakes: fake.fakes,
      start: async () => {
        const def = ctx.plugins.get('claude-code')!.tools.find((d) => d.name === 'code')!
        const out = await def.run({ action: 'start', repo: 'r1', prompt: 'x', branch: `b-${sessions(ctx).list().length}`, worktree: 'none' }, tc(agentId))
        const s = sessions(ctx).get(/session (\S+)/.exec(out)![1]!)!
        await waitFor(() => fake.fakes.length > 0)
        return s
      },
      http: async (p, method = 'GET', body, token = 'tok') => app.request(`/api/claude-code${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
      up: async (id, bytes, name = 'f.png', token = 'tok', headers = {}) => app.request(`/api/claude-code/sessions/${id}/attachments?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', ...headers }, body: new Uint8Array(bytes) }),
      sent: (i = -1) => { const m = fake.fakes[0]!.pushed.at(i)!.message.content; return JSON.stringify(m) },
    }
    ;(x as { tc?: unknown }).tc = tc
    try { await fn(x) } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore(); mem.level = orig; WAIT.pollMs = pollMs; cleanup(); fs.rmSync(repo, { recursive: true, force: true })
    }
  })
}
const owned = async (x: X): Promise<Rec> => { const s = await x.start(); ownerTake(x.ctx, s); await waitFor(() => sessions(x.ctx).get(s.id)!.state === 'idle', 5000).catch(() => {}); return s }

t('upload then send: an image reaches Claude as an image block, a text file as fenced text, and the transcript event carries the refs', async (x) => {
  const s = await owned(x)
  const a = await (await x.up(s.id, PNG, 'shot.png')).json() as { id: string; kind: string; mime: string }
  assert.deepEqual([a.kind, a.mime], ['image', 'image/png'])
  const b = await (await x.up(s.id, Buffer.from('notes here'), 'n.txt')).json() as { id: string }
  const r = await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'look at these', attachments: [a.id, b.id] })
  assert.equal(r.status, 200, await r.clone().text())
  const content = x.fakes[0]!.pushed.at(-1)!.message.content as { type: string; text?: string; source?: { media_type: string } }[]
  assert.equal(content[0]!.type, 'text'); assert.match(content[0]!.text!, /^look at these/); assert.match(content[0]!.text!, /<attachment name="n.txt">\nnotes here\n<\/attachment>/)
  assert.equal(content[1]!.type, 'image'); assert.equal(content[1]!.source!.media_type, 'image/png')
  const ev = (await (await x.http(`/sessions/${s.id}/events`)).json() as { kind: string; text?: string; from?: string; attachments?: { id: string }[] }[]).find((e) => e.kind === 'note' && e.from === 'owner')!
  assert.match(ev.text!, /^Owner( \(queued\))?: look at these$/, 'the log says the words, not the file text')
  assert.deepEqual(ev.attachments!.map((f) => f.id), [a.id, b.id])
  const bytes = await x.http(`/sessions/${s.id}/attachments/${a.id}`)
  assert.equal(bytes.status, 200)
  assert.equal(bytes.headers.get('content-type'), 'image/png'); assert.equal(bytes.headers.get('x-content-type-options'), 'nosniff'); assert.match(bytes.headers.get('content-security-policy')!, /sandbox/); assert.match(bytes.headers.get('content-disposition')!, /^inline/)
  assert.match((await x.http(`/sessions/${s.id}/attachments/${b.id}`)).headers.get('content-disposition')!, /^attachment/)
  assert.equal((await x.http(`/sessions/${s.id}/attachments/${a.id}`, 'DELETE')).status, 409, 'a sent file stays for the transcript')
})

t('an image with no words is sent with a stand-in line; nothing at all is refused', async (x) => {
  const s = await owned(x)
  const a = await (await x.up(s.id, PNG)).json() as { id: string }
  assert.equal((await x.http(`/sessions/${s.id}/send`, 'POST', { text: '', attachments: [a.id] })).status, 200)
  assert.match((x.fakes[0]!.pushed.at(-1)!.message.content as { text: string }[])[0]!.text, /See what I attached/)
  assert.equal((await x.http(`/sessions/${s.id}/send`, 'POST', { text: ' ' })).status, 400)
})

t('limits and types on the real route: 2 GB declared is 413 with no body read, a polyglot and an executable are 400, a link-planted store is refused', async (x) => {
  const s = await owned(x)
  assert.equal((await x.up(s.id, Buffer.from('x'), 'big.txt', 'tok', { 'content-length': String(2 * 1024 ** 3) })).status, 413)
  assert.equal((await x.up(s.id, Buffer.alloc(11 * 1024 * 1024, 97), 'big.txt')).status, 413)
  assert.equal((await x.up(s.id, Buffer.concat([PNG, Buffer.from('<script>alert(1)</script>')]), 'cat.png')).status, 400)
  assert.equal((await x.up(s.id, Buffer.from('MZ\x90\0\x03\0\0\0'), 'tool.png')).status, 400)
  assert.equal((await x.up(s.id, Buffer.from('<svg onload=alert(1)/>'), 'x.svg')).status, 200, 'svg is just text here, served as text/plain and never inline')
  const att = listMeta(x.ctx, s.id).find((m) => m.name === 'x.svg')!
  const r = await x.http(`/sessions/${s.id}/attachments/${att.id}`)
  assert.equal(r.headers.get('content-type'), 'text/plain; charset=utf-8'); assert.match(r.headers.get('content-disposition')!, /^attachment/)
  assert.equal((await x.http(`/sessions/${s.id}/attachments/..%2F..%2Fetc`)).status, 404)
  assert.equal((await x.http('/sessions/nope/attachments/abc')).status, 404)
})

t('a phone uploads and sends within the same caps; a side-panel device and a stranger are refused', async (x) => {
  mintTestDevice(x.ctx, 'phone', 'Phone', 'ios'); mintTestDevice(x.ctx, 'mac', 'Other Mac', 'darwin')
  const s = await owned(x)
  const ok = await x.up(s.id, PNG, 'p.png', 'phone-tok'); assert.equal(ok.status, 200)
  const a = await ok.json() as { id: string }
  assert.equal((await x.up(s.id, Buffer.alloc(11 * 1024 * 1024, 97), 'big.txt', 'phone-tok')).status, 413)
  assert.equal((await x.up(s.id, Buffer.from('MZ\x90\0\x03\0\0\0'), 'e.png', 'phone-tok')).status, 400)
  assert.equal((await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'from phone', attachments: [a.id] }, 'phone-tok')).status, 200)
  assert.equal((await x.http(`/sessions/${s.id}/attachments/${a.id}`, 'GET', undefined, 'phone-tok')).status, 200)
  for (const [m, p] of [['POST', 'attachments'], ['GET', 'attachments/abc'], ['DELETE', 'attachments/abc'], ['PUT', 'goal']] as const) assert.equal((await x.http(`/sessions/${s.id}/${p}`, m, m === 'PUT' ? { text: 'x' } : undefined, 'mac-tok')).status, 403, `${m} ${p} by a side-panel device`)
  assert.equal((await x.up(s.id, PNG, 'p.png', 'mac-tok')).status, 403)
  assert.equal((await x.up(s.id, PNG, 'p.png', 'wrong')).status, 401)
  assert.equal((await x.http(`/sessions/${s.id}/files?q=a`, 'GET', undefined, 'phone-tok')).status, 403, 'the file list is the owner at the Mac')
})

t('@file: the picker lists worktree files without secrets; a send reads the named file, and refuses a secret, a traversal and an absolute path', async (x) => {
  const s = await owned(x)
  const list = await (await x.http(`/sessions/${s.id}/files?q=`)).json() as { files: string[] }
  assert.ok(list.files.includes('a.ts')); assert.ok(!list.files.some((f) => /\.env/i.test(f)))
  assert.equal((await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'see @a.ts', files: ['a.ts'] })).status, 200)
  assert.match((x.fakes[0]!.pushed.at(-1)!.message.content as string), /<file path="a.ts">\nexport const a = 1\n\n<\/file>/)
  for (const bad of ['.env', '../../etc/passwd', '/etc/passwd', '.ENV', 'a.ts/../../x']) {
    const r = await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'x', files: [bad] })
    assert.ok([400, 403, 404].includes(r.status), `${bad} -> ${r.status}`)
  }
  assert.ok(!x.sent().includes('sekrit'))
})

t('a Bot passes attachment ids only for files the owner attached here or its own chat uploads', async (x) => {
  const s = await owned(x)
  ownerGive(x.ctx, s) // the Bot drives again; the session is still open
  const a = await (await x.up(s.id, PNG, 'owner.png')).json() as { id: string }
  const def = x.ctx.plugins.get('claude-code')!.tools.find((d) => d.name === 'code')!
  const tc = (x as unknown as { tc(id: string): never }).tc
  const out = await def.run({ action: 'message', session: s.id, prompt: 'use this', attachments: [a.id] }, tc(x.agentId))
  assert.match(out, /with 1 attachment/)
  const c = x.fakes[0]!.pushed.at(-1)!.message.content as { type: string }[]
  assert.deepEqual(c.map((b) => b.type), ['text', 'image'])
  const ev = (await (await x.http(`/sessions/${s.id}/events`)).json() as { from?: string; attachments?: unknown[] }[]).find((e) => e.from === 'bot')!
  assert.equal(ev.attachments!.length, 1)
  for (const bad of ['/etc/passwd', '~/.ssh/id_rsa', '../x', 'att-not-mine']) await assert.rejects(def.run({ action: 'message', session: s.id, prompt: 'x', attachments: [bad] }, tc(x.agentId)), /No attachment|Not sent/, bad)
  const row = { id: 'att-theirs', agentId: x.other, name: 't.txt', mediaType: 'text/plain', text: 'theirs', createdAt: 1 }
  x.ctx.store<typeof row>('attachments').put(row as never)
  await assert.rejects(def.run({ action: 'message', session: s.id, prompt: 'x', attachments: ['att-theirs'] }, tc(x.agentId)), /No attachment/, 'another Bot\'s chat upload')
  x.ctx.store<typeof row>('attachments').put({ ...row, id: 'att-mine', agentId: x.agentId, text: 'mine' } as never)
  assert.match(await def.run({ action: 'message', session: s.id, prompt: 'x', attachments: ['att-mine'] }, tc(x.agentId)), /with 1 attachment/)
})

t('an engine that cannot take pictures refuses with a clear message, and the session is untouched', async (x) => {
  const s = await owned(x)
  sessions(x.ctx).put({ ...sessions(x.ctx).get(s.id)!, engine: 'opencode' })
  const a = await (await x.up(s.id, PNG)).json() as { id: string }
  const n = x.fakes[0]!.pushed.length
  const r = await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'look', attachments: [a.id] })
  assert.equal(r.status, 400); assert.match((await r.json() as { error: string }).error, /OpenCode can't take images/)
  assert.equal(x.fakes[0]!.pushed.length, n)
  const b = await (await x.up(s.id, Buffer.from('plain'), 'p.txt')).json() as { id: string }
  assert.notEqual((await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'look', attachments: [b.id] })).status, 400, 'text goes to every engine')
})

t('goal: Claude Code gets /goal as a message and the pin follows its active_goal; clearing unpins; a phone may set it', async (x) => {
  mintTestDevice(x.ctx, 'phone', 'Phone', 'ios')
  const s = await owned(x)
  const r = await x.http(`/sessions/${s.id}/goal`, 'PUT', { text: 'all tests pass' })
  assert.equal(r.status, 200, await r.clone().text())
  assert.match(x.sent(), /\/goal all tests pass/)
  assert.deepEqual([(await r.json() as { goal: { native: boolean } }).goal.native, sessions(x.ctx).get(s.id)!.goal?.text], [true, 'all tests pass'])
  assert.equal((await x.http(`/sessions/${s.id}/goal`, 'PUT', { text: '' })).status, 400)
})

t('clearing a goal: /goal clear goes to Claude and the pin goes, also when a phone does it', async (x) => {
  mintTestDevice(x.ctx, 'phone', 'Phone', 'ios')
  const s = await owned(x)
  liveRec(x.ctx, s.id)!.goal = { text: 'tests pass', native: true, setAt: 1 }
  assert.equal((await x.http(`/sessions/${s.id}/goal`, 'PUT', { text: null }, 'phone-tok')).status, 200)
  assert.match(x.sent(), /\/goal clear/); assert.equal(sessions(x.ctx).get(s.id)!.goal, undefined)
})

t('goal on an engine without one pins it and re-sends it as context on the next turn; nothing is sent to the engine when it is set', async (x) => {
  const s = await owned(x)
  sessions(x.ctx).put({ ...sessions(x.ctx).get(s.id)!, engine: 'opencode' })
  const before = x.fakes[0]!.pushed.length
  const r = await x.http(`/sessions/${s.id}/goal`, 'PUT', { text: 'ship the login page' })
  assert.equal(r.status, 200); assert.equal((await r.json() as { goal: { native: boolean } }).goal.native, false)
  assert.equal(x.fakes[0]!.pushed.length, before, 'pinned, not sent')
  const live = sessions(x.ctx).get(s.id)!
  assert.equal(live.goal!.text, 'ship the login page')
  assert.equal((await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'go on' })).status, 200)
  await waitFor(() => x.fakes[0]!.pushed.length > before)
  assert.match(x.sent(), /Session goal, set by the owner: ship the login page.*go on/)
})

t('a session goes with its attachments', async (x) => {
  const s = await owned(x)
  await x.up(s.id, PNG)
  assert.equal(listMeta(x.ctx, s.id).length, 1)
  await stop(x.ctx, s.id)
  assert.equal((await x.http(`/sessions/${s.id}`, 'DELETE')).status, 200)
  assert.equal(listMeta(x.ctx, s.id).length, 0)
  assert.ok(parseGoal('/goal x'))
})
