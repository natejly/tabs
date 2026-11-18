import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import type { Msg, TurnRequest } from '../../claude.js'
import { ConfigError, NeedsUnattendedModel } from '../../claude.js'
import { ProviderError } from '../../providers/wire.js'
import { TEST_BIN, TEST_HOME } from './cli.js'
import { botConfig, createOpenCodeClient, mapFailure, ocRef, parseJson } from './client.js'
import { startFakeOpenAI, writeFakeConfig, type FakeOpenAI } from './fakeopenai.js'
import { botRules } from './perm.js'

// REAL `opencode serve` (its own isolated HOME and XDG dirs, never the owner's config or login) against a local fake OpenAI server: no model provider is ever called.
const BIN = process.env[TEST_BIN] ?? ['/opt/homebrew/bin/opencode', '/usr/local/bin/opencode'].find((p) => fs.existsSync(p))
const real = { skip: BIN ? false : 'opencode is not installed' }

let fake: FakeOpenAI
let home: string
let work: string
let wrapper: string
let pids: string
const prev = { home: process.env[TEST_HOME], bin: process.env[TEST_BIN] }
before(async () => {
  if (!BIN) return
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-client-'))
  home = path.join(work, 'home')
  process.env[TEST_HOME] = home
  fake = await startFakeOpenAI()
  writeFakeConfig(home, fake.url)
  // Records the server's pid (exec keeps it), so a test can prove nothing is left running.
  pids = path.join(work, 'pids.txt')
  wrapper = path.join(work, 'opencode-wrapper.sh')
  fs.writeFileSync(wrapper, `#!/bin/sh\nif [ "$1" = serve ]; then echo $$ >> "${pids}"; fi\nexec "${BIN}" "$@"\n`, { mode: 0o755 })
})
after(async () => {
  if (!BIN) return
  await fake.close()
  if (prev.home === undefined) delete process.env[TEST_HOME]; else process.env[TEST_HOME] = prev.home
  if (prev.bin === undefined) delete process.env[TEST_BIN]; else process.env[TEST_BIN] = prev.bin
  fs.rmSync(work, { recursive: true, force: true })
})

const started = (): number[] => (fs.existsSync(pids) ? fs.readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number) : [])
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }
const until = async (fn: () => boolean, ms = 8000): Promise<boolean> => { for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 50))) if (fn()) return true; return fn() }

const TOOLS = [{ name: 'memory_save', description: 'Save a note', input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }, { name: 'web_search', description: 'Search', input_schema: { type: 'object', properties: { q: { type: 'string' } } } }] as unknown as TurnRequest['tools']
const SYS = [{ type: 'text', text: 'You are a Bot. BOT-SYSTEM-MARK', cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'It is Tuesday.' }] as unknown as TurnRequest['system']
const req = (text: string, o: Partial<TurnRequest> = {}): TurnRequest => ({ model: 'opencode:fake/fake-1', system: SYS, messages: [{ role: 'user', content: text }], tools: TOOLS, effort: 'medium', agentId: 'a1', sessionId: `s${Math.random()}`, source: 'user', ...o })
const handlers = () => { const seen: string[] = []; return { seen, h: { start: (k: string) => void seen.push(`start:${k}`), delta: (k: string, t: string) => void seen.push(`${k}:${t}`), tool: (n: string) => void seen.push(`tool:${n}`), usage: (t: { input: number; output: number }) => void seen.push(`usage:${t.input}/${t.output}`), toolInput: () => undefined } } }
const mk = (o: { enabled?: () => boolean } = {}) => createOpenCodeClient({ enabled: o.enabled ?? (() => true), bin: () => wrapper })
const resultFor = (id: string, text: string): Msg => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] }) as Msg
/** The loop's next request after a tool_use message: history + the assistant message + our result. */
const after_ = (r: TurnRequest, msg: { content: unknown }, ...res: Msg[]): TurnRequest => ({ ...r, messages: [...r.messages, { role: 'assistant', content: msg.content } as Msg, ...res] })

// ---- pure ----

test('the client and the MCP host import nothing that can run a Boathouse tool', () => {
  const here = path.dirname(new URL(import.meta.url).pathname)
  for (const f of [path.join(here, 'client.ts'), path.join(here, '..', 'claude-plan', 'mcphost.ts')]) {
    const src = fs.readFileSync(f, 'utf8')
    const imports = [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]!)
    assert.deepEqual(imports.filter((i) => /loop|approvals|toolpipeline|gate|tools\/types|snapshot/.test(i)), [], f)
    assert.doesNotMatch(src, /\bdef\.run\b|\.run\(/, f)
  }
})

test('ocRef: `opencode:<provider>/<model>`; the model id may hold slashes', () => {
  assert.deepEqual(ocRef('opencode:fireworks-ai/accounts/fireworks/models/glm-5p3'), { providerID: 'fireworks-ai', id: 'accounts/fireworks/models/glm-5p3' })
  assert.deepEqual(ocRef('opencode:fake/fake-1'), { providerID: 'fake', id: 'fake-1' })
  for (const bad of ['opencode:nope', 'opencode:/x', 'opencode:x/']) assert.equal(ocRef(bad), undefined, bad)
})

test('botRules: deny everything, then only our MCP server\'s tools', () => {
  assert.deepEqual(botRules('boathouse'), [{ action: '*', resource: '*', effect: 'deny' }, { action: 'boathouse_*', resource: '*', effect: 'allow' }])
  const c = botConfig({ system: 'S' }) as any
  assert.equal(c.agents['boathouse-bot'].system, 'S')
  assert.deepEqual(c.permissions, botRules('boathouse'))
  assert.deepEqual(c.agents['boathouse-bot'].permissions, botRules('boathouse'))
  assert.equal(c.mcp, undefined, 'the MCP server (and its token) is added to the running server, never written to the config file')
  assert.ok((botConfig({ system: '' }) as any).agents['boathouse-bot'].system, 'an empty prompt still names an agent')
})

test('mapFailure: sign-in problems say how to sign in; others keep the provider\'s words', () => {
  const a = mapFailure({ type: 'provider.auth', message: 'bad key', status: 401 })
  assert.ok(a instanceof ConfigError && /opencode auth login/.test(a.message), a.message)
  assert.ok(mapFailure({ type: 'x', status: 403 }) instanceof ConfigError)
  const p = mapFailure({ type: 'provider.rate_limit', message: 'slow down', status: 429 })
  assert.ok(p instanceof ProviderError && p.status === 429 && /slow down/.test(p.message))
  assert.ok(mapFailure(undefined) instanceof ProviderError)
})

test('parseJson: a fenced or wrapped object is read; missing required keys or no object is a ProviderError', () => {
  const schema = { required: ['ok'] }
  assert.deepEqual(parseJson('```json\n{"ok": true}\n```', schema), { ok: true })
  assert.deepEqual(parseJson('Sure! {"ok": 1} hope that helps', schema), { ok: 1 })
  for (const bad of ['', 'nope', '[1]', '{"x":1}']) assert.throws(() => parseJson(bad, schema), ProviderError, bad)
})

// ---- real OpenCode, fake model ----

test('a plain text turn: the system prompt reaches the model, the model sees only Boathouse tools, text streams, tokens are counted', real, async () => {
  const c = mk()
  const { seen, h } = handlers()
  const n = fake.requests.length
  try {
    const m = await c.stream(req('say hi'), h as never)
    assert.equal(m.stop_reason, 'end_turn')
    assert.deepEqual(m.content.map((b: any) => [b.type, b.text]), [['text', 'Hello from the fake provider.']])
    assert.deepEqual([m.usage.input_tokens, m.usage.output_tokens], [10, 5])
    assert.ok(seen.includes('start:text') && seen.includes('text:Hello from the fake provider.'), seen.join('|'))
    assert.ok(seen.includes('usage:10/5'))
    const sent = fake.requests[n]!
    const sys = String((sent.messages[0] as any).content)
    assert.ok(sys.includes('BOT-SYSTEM-MARK'), 'the stable system prompt is OpenCode\'s system prompt')
    assert.ok(!sys.includes('It is Tuesday.'), 'the volatile part rides with the message, so it never respawns the process')
    assert.ok(JSON.stringify(sent.messages.at(-1)).includes('It is Tuesday.'))
    // OpenCode's own tools (shell, edit, read, web, subagent, Code Mode, question, skill) are all gone: only ours are offered
    assert.deepEqual((sent.tools ?? []).map((t) => t.function.name).sort(), ['boathouse_memory_save', 'boathouse_web_search'])
  } finally { c.stopAll() }
})

test('a tool call is parked, returned to the loop as tool_use, and the loop\'s result (never OpenCode\'s) carries the turn on', real, async () => {
  const c = mk()
  try {
    const r1 = req('CALLS: memory_save|{"text":"hi"};web_search|{"q":"x"}')
    const m1 = await c.stream(r1, handlers().h as never)
    assert.equal(m1.stop_reason, 'tool_use')
    const uses = m1.content.filter((b: any) => b.type === 'tool_use') as any[]
    assert.deepEqual(uses.map((u) => [u.name, u.input]), [['memory_save', { text: 'hi' }], ['web_search', { q: 'x' }]], 'both calls of the step arrive in one message')
    const before = fake.requests.length
    await new Promise((r) => setTimeout(r, 400))
    assert.equal(fake.requests.length, before, 'the model is not asked again until the loop has answered')
    // the loop ran the tools through its gate; its results go back
    const m2 = await c.stream(after_(r1, m1, resultFor(uses[0].id, 'RESULT-ONE'), resultFor(uses[1].id, 'RESULT-TWO')), handlers().h as never)
    assert.equal(m2.stop_reason, 'end_turn')
    const said = (m2.content[0] as any).text as string
    assert.ok(said.includes('RESULT-'), said) // the fake model reads the last tool result it was given
    const tail = JSON.stringify(fake.requests.at(-1)!.messages)
    assert.ok(tail.includes('RESULT-ONE') && tail.includes('RESULT-TWO'), 'both results reached the model')
    assert.ok(m2.usage.input_tokens >= 20, 'the tool step\'s tokens ride on the next message')
    // the session is reused: still one process
    const one = started().length
    const m3 = await c.stream({ ...r1, messages: [...after_(r1, m1, resultFor(uses[0].id, 'RESULT-ONE'), resultFor(uses[1].id, 'RESULT-TWO')).messages, { role: 'assistant', content: m2.content } as Msg, { role: 'user', content: 'thanks' }], sessionId: r1.sessionId }, handlers().h as never)
    assert.equal(m3.stop_reason, 'end_turn')
    assert.equal(started().length, one, 'a follow-up message did not start another OpenCode')
  } finally { c.stopAll() }
})

test('an OpenCode built-in tool never runs: shell is not offered, and a request for it only gets a reply', real, async () => {
  const c = mk()
  const marker = path.join(work, 'shell-ran')
  try {
    const m = await c.stream(req(`SHELL: touch ${marker}`), handlers().h as never)
    assert.equal(m.stop_reason, 'end_turn')
    assert.ok(!fs.existsSync(marker), 'the shell command did not run')
    assert.ok(!(fake.requests.at(-1)!.tools ?? []).some((t) => /^(shell|edit|write|read|webfetch|execute|glob|grep)$/.test(t.function.name)))
  } finally { c.stopAll() }
})

test('Stop mid-turn: the abort signal ends the call and the OpenCode process dies', real, async () => {
  const c = mk()
  const ctl = new AbortController()
  const before = started().length
  try {
    const p = c.stream(req('SLOW: take your time', { signal: ctl.signal }), handlers().h as never)
    assert.ok(await until(() => started().length > before && fake.requests.length >= 0), 'a server started')
    await new Promise((r) => setTimeout(r, 1500)) // the turn is running
    const pid = started().at(-1)!
    assert.ok(alive(pid))
    ctl.abort()
    await assert.rejects(p, (e: Error) => e.name === 'AbortError')
    assert.ok(await until(() => !alive(pid), 5000), 'the process is gone')
  } finally { c.stopAll() }
})

test('Stop all (stopAll) kills a session that is parked on a tool call, and says how many it stopped', real, async () => {
  const c = mk()
  const m = await c.stream(req('CALLS: memory_save|{"text":"x"}'), handlers().h as never)
  assert.equal(m.stop_reason, 'tool_use')
  const pid = started().at(-1)!
  assert.ok(alive(pid))
  assert.equal(c.stopAll(), 1)
  assert.ok(await until(() => !alive(pid), 5000))
})

test('a provider sign-in failure becomes a ConfigError that says how to sign in', real, async () => {
  const c = mk()
  try {
    await assert.rejects(c.stream(req('FAILNOW please'), handlers().h as never), (e: Error) => e instanceof ConfigError && /opencode auth login/.test(e.message))
  } finally { c.stopAll() }
})

test('not signed in at all: a ConfigError naming `opencode auth login`, and nothing is left running', real, async () => {
  const bare = path.join(work, 'bare')
  process.env[TEST_HOME] = bare // no provider configured
  const c = mk()
  const before = started().length
  try {
    await assert.rejects(c.stream(req('hi'), handlers().h as never), (e: Error) => e instanceof ConfigError && /opencode auth login/.test(e.message))
    for (const pid of started().slice(before)) assert.ok(await until(() => !alive(pid), 5000))
  } finally { process.env[TEST_HOME] = home; c.stopAll() }
})

test('a model OpenCode does not offer is a ConfigError, not a hang', real, async () => {
  const c = mk()
  try {
    await assert.rejects(c.stream(req('hi', { model: 'opencode:fake/no-such-model' }), handlers().h as never), (e: Error) => e instanceof ConfigError && /does not offer fake\/no-such-model/.test(e.message))
  } finally { c.stopAll() }
})

test('attended chats only, and only while switched on', real, async () => {
  let on = true
  const c = mk({ enabled: () => on })
  try {
    for (const source of ['routine', 'heartbeat', 'agent', 'voice', undefined]) await assert.rejects(c.stream(req('hi', { source: source as never }), handlers().h as never), NeedsUnattendedModel, String(source))
    assert.equal(c.runsUnattended!('opencode:x/y', 'user'), true)
    assert.equal(c.runsUnattended!('opencode:x/y', 'routine'), false)
    on = false
    await assert.rejects(c.stream(req('hi'), handlers().h as never), (e: Error) => e instanceof ConfigError && /Settings/.test(e.message))
    assert.equal(c.runsUnattended!('opencode:x/y', 'user'), false)
    await assert.rejects(c.review({ model: 'opencode:fake/fake-1', system: 's', user: 'u', schema: {} }), ConfigError)
  } finally { c.stopAll() }
})

test('review: one generation on a tool-less server; the schema rides in the prompt and the answer is parsed and checked', real, async () => {
  const c = mk()
  try {
    const out = await c.review({ model: 'opencode:fake/fake-1', system: 'Judge.', user: 'Is it fine?', schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } })
    assert.deepEqual(out, { ok: true })
    await assert.rejects(c.review({ model: 'opencode:fake/fake-1', system: 'Judge.', user: 'Is it fine?', schema: { type: 'object', required: ['verdict'] } }), ProviderError)
    await assert.rejects(c.review({ model: 'opencode:fake/fake-1', system: 's', user: 'u', schema: {}, source: 'routine' }), ConfigError)
    const pid = started().at(-1)!
    assert.ok(alive(pid), 'the review server is shared between calls')
    await c.review({ model: 'opencode:fake/fake-1', system: 'Judge.', user: 'again', schema: { required: ['ok'] } })
    assert.equal(started().at(-1), pid)
  } finally { c.stopAll() }
})

test('nothing is left running: every server this file started is gone', real, async () => {
  for (const pid of started()) assert.ok(await until(() => !alive(pid), 8000), `pid ${pid} still alive`)
  const left = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(work) && l.includes('serve'))
  assert.deepEqual(left, [])
})
