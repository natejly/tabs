import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { CODE_ENGINE_LABELS, CODE_ENGINES, engineShipsItself, knownEngine } from '@boathouse/protocol'
import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { FakeClaude, makeCtx } from '../../testutil.js'
import agents from '../agents/index.js'
import { createApp } from '../../http.js'
import { afterTheFact, engineFor, pickEngine, registeredEngine } from '../claude-code/engines.js'
import { readIntent, switchPhrase } from '../claude-code/intent.js'
import type { Rec } from '../claude-code/store.js'
import { buildArgs, EDIT_ALLOW } from './args.js'
import { grokEnv, NOT_INSTALLED, resolveGrok, SIGNED_OUT, TEST_BIN, TEST_HOME } from './cli.js'
import grokPlugin from './index.js' // registers the engine
import { FALLBACK_MODELS, matchGrokModel, parseModels } from './models.js'
import { newParseState, parseLine, resultOf, toolUse } from './parse.js'
import { accessOf, failure, grokQuery, oneLine } from './query.js'
import { grokStatus, readStatus, resetStatus } from './status.js'

const FAKE = path.join(import.meta.dirname, 'fakegrok.mjs')
let home: string
let work: string
let logFile: string
type Run = { argv: string[]; cwd: string; pid: number; apiKey: boolean; autoupdate?: string; home: string }
const runs = (): Run[] => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const alive = (p: number): boolean => { try { process.kill(p, 0); return true } catch { return false } }
const fixture = (n: string): string[] => fs.readFileSync(path.join(import.meta.dirname, `fixtures/${n}.jsonl`), 'utf8').trim().split('\n')

before(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-home-'))
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-work-'))
  logFile = path.join(home, 'fake.log')
  Object.assign(process.env, { [TEST_BIN]: FAKE, [TEST_HOME]: home, FAKE_GROK_LOG: logFile })
})
beforeEach(() => { fs.rmSync(logFile, { force: true }); resetStatus(); delete process.env.FAKE_GROK_AUTH })
afterEach(() => { afterTheFact.needsHuman = undefined })
after(() => {
  for (const k of [TEST_BIN, TEST_HOME, 'FAKE_GROK_LOG', 'FAKE_GROK_AUTH', 'XAI_API_KEY', 'CURSOR_API_KEY', 'GROK_API_KEY']) delete process.env[k]
  fs.rmSync(home, { recursive: true, force: true })
  fs.rmSync(work, { recursive: true, force: true })
})

// ---- pure: streaming-messages-json -> SDK messages ----
const feed = (lines: string[], cwd = '/work/repo') => { const st = newParseState(); return { st, msgs: lines.flatMap((l) => parseLine(cwd, l, st)) } }
const blocks = (m: Record<string, any>): Record<string, any>[] => m.message.content

test('parse: init carries the session id; text, thinking, tool_use and tool_result are SDK-shaped, one row per block; grok tool names become Claude\'s', () => {
  const { st, msgs } = feed(fixture('stream.synthetic'), '/work/repo')
  assert.equal(st.sessionId, 'sess-synthetic-1')
  assert.equal(msgs[0]!.subtype, 'init')
  assert.equal(msgs[0]!.session_id, 'sess-synthetic-1')
  const rows = msgs.filter((m) => m.type === 'assistant').flatMap(blocks)
  assert.deepEqual(rows.map((b) => b.type === 'tool_use' ? `${b.id}:${b.name}` : b.type), ['thinking', 'text', 't1:LS', 't2:Grep', 't3:Glob', 't4:Read', 't5:Bash', 't6:Bash', 't7:TodoWrite', 't8:mcp__grok__web_search', 't9:mcp__grok__my_server__do_it'])
  const use = (id: string) => rows.find((b) => b.id === id)!.input
  assert.deepEqual(use('t1'), { path: '/work/repo' })
  assert.deepEqual(use('t2'), { pattern: 'TODO', path: '/work/repo/src' })
  assert.deepEqual(use('t3'), { pattern: '**/*.ts', path: '/work/repo' })
  assert.deepEqual(use('t4'), { file_path: '/work/repo/README.md', offset: 1, limit: 5 })
  assert.deepEqual(use('t5'), { command: 'cd /work/repo/sub && ls' })
  assert.deepEqual(use('t6'), { command: 'rm /work/repo/old.txt' })
  assert.deepEqual(use('t7'), { todos: [{ content: 'one', activeForm: 'one', status: 'in_progress' }, { content: 'two', activeForm: 'two', status: 'completed' }] })
  const res = msgs.filter((m) => m.type === 'user').flatMap(blocks)
  assert.deepEqual(res.map((r) => [r.tool_use_id, r.content, r.is_error]), [['t1', 'a.ts\nb.ts', false], ['t5', 'boom\n', true], ['t4', '# Repo\n', false]]) // a shell that exited 2 is an error; the tagged JSON is unwrapped
  const r = msgs.at(-1)!
  assert.equal(r.type, 'result')
  assert.equal(r.subtype, 'success')
  assert.equal(r.result, 'Done.')
  assert.deepEqual(r.usage, { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3, cache_creation_input_tokens: 0 })
  assert.ok(st.done)
})

test('parse: a REAL capture (grok 2.0.15) — a read, a write, an edit and a read-only shell command — maps onto Read, Write, Edit and Bash with absolute paths', () => {
  const { msgs } = feed(fixture('stream.live.edit'), '/tmp/grok-probe')
  const uses = msgs.filter((m) => m.type === 'assistant').flatMap(blocks).filter((b) => b.type === 'tool_use')
  assert.deepEqual(uses.map((u) => u.name), ['Read', 'Write', 'Edit', 'Bash'])
  assert.equal(uses[0]!.input.file_path, '/tmp/grok-probe/hello.txt')
  assert.deepEqual(uses[1]!.input, { file_path: '/tmp/grok-probe/note.txt', content: 'done\n' })
  assert.equal(uses[2]!.input.old_string, 'hello world')
  assert.equal(uses[2]!.input.new_string, 'bye')
  const res = msgs.filter((m) => m.type === 'user').flatMap(blocks)
  assert.equal(res[0]!.content, 'hello world\n') // ReadFile: the raw output, not the JSON wrapper
  assert.match(res[1]!.content, /note\.txt has been created/)
  assert.equal(res.at(-1)!.content, 'hello.txt\nnote.txt\n')
  assert.ok(res.every((r) => r.is_error === false))
  assert.equal(msgs.at(-1)!.subtype, 'success')
})

test('parse: a REAL capture of a refused write is an error result "cancelled" and a refused row; unknown events, bad lines and odd args never throw', () => {
  const { msgs, st } = feed(fixture('stream.live.refused'), '/tmp/grok-probe')
  const res = msgs.filter((m) => m.type === 'user').flatMap(blocks)
  assert.equal(res[1]!.is_error, true)
  assert.match(res[1]!.content, /No one can approve this action/)
  const r = msgs.at(-1)!
  assert.equal(r.subtype, 'error_during_execution')
  assert.deepEqual(r.errors, ['cancelled'])
  assert.ok(st.done)
  const odd = feed(['{"type":"brand_new"}', 'not json', '', '[1]', '{"type":"assistant"}', '{"type":"assistant","message":{"content":[{"type":"tool_use"},{"type":"tool_use","id":"a","name":"read_file","input":null},7]}}', '{"type":"user","message":{"content":[{"type":"tool_result"}]}}', '{"type":"result"}']).msgs
  assert.deepEqual(odd.map((m) => m.type), ['assistant', 'result'])
  assert.deepEqual(toolUse('/w', 'read_file', null), { name: 'Read', input: { file_path: '' } })
  assert.equal(toolUse('/w', 'Weird Name!', { a: 1 }).name, 'mcp__grok__Weird_Name_')
  assert.deepEqual(resultOf('plain text', false), { text: 'plain text', isError: false })
})

test('toolUse: the file tools take the path under any of its spellings, and a relative path is made absolute against the session folder', () => {
  assert.deepEqual(toolUse('/w', 'read_file', { target_file: 'a/b.ts' }).input, { file_path: '/w/a/b.ts' })
  assert.deepEqual(toolUse('/w', 'write', { file_path: '../x', content: 'c' }).input, { file_path: '/x', content: 'c' })
  assert.equal(toolUse('/w', 'search_replace', { file_path: '/etc/hosts', old_string: 'a', new_string: 'b' }).name, 'Edit')
  assert.equal(toolUse('/w', 'StrReplace', { path: 'f', old_string: 'a', new_string: 'b' }).name, 'Edit')
  assert.deepEqual(toolUse('/w', 'hashline_edit', { path: '/home/x/.ssh/config' }).input.file_path, '/home/x/.ssh/config')
  assert.equal(toolUse('/w', 'run_terminal_cmd', { command: 'ls' }).name, 'Bash')
  assert.equal(toolUse('/w', 'spawn_subagent', { prompt: 'x' }).name, 'mcp__grok__spawn_subagent')
})

// ---- argv ----
test('buildArgs: headless streaming-messages-json, the prompt after `--`, model and resume only when given, no key and no yolo outside Skip', () => {
  const base = buildArgs({ prompt: 'update the changelog', cwd: '/w' })
  assert.deepEqual(base, ['-p', '--output-format', 'streaming-messages-json', '--cwd', '/w', '--allow', EDIT_ALLOW, '--', 'update the changelog'])
  assert.equal(EDIT_ALLOW, 'Edit(./**)')
  const full = buildArgs({ prompt: '-x', model: 'grok-4.6', resumeId: 'sess-1', cwd: '/w', access: 'default' })
  assert.deepEqual(full.slice(-6), ['--resume', 'sess-1', '--allow', EDIT_ALLOW, '--', '-x'])
  assert.equal(full[full.indexOf('--model') + 1], 'grok-4.6')
  const ask = buildArgs({ prompt: 'p', cwd: '/w', access: 'ask' })
  assert.ok(ask.includes('--deny') && !ask.includes('--allow') && !ask.includes('--always-approve'))
  const skip = buildArgs({ prompt: 'p', cwd: '/w', access: 'force' })
  assert.ok(skip.includes('--always-approve') && !skip.includes('--allow'))
  for (const a of [base, full, ask, skip]) { assert.ok(!a.includes('--yolo') && !a.includes('bypassPermissions') && !a.includes('--permission-mode') && !a.some((x) => /api.?key/i.test(x))); assert.equal(a.at(-2), '--') }
  assert.ok(!base.includes('--always-approve'))
})

// ---- models ----
const LIVE = 'You are logged in with cursor.com.\n\nDefault model: grok-4.7\n\nAvailable models:\n  - default\n  * grok-4.7 (default)\n  - grok-4.6\n  - composer-2.5\n  - claude-opus-5-5\n  - gpt-5.5\n'

test('parseModels: the live `grok models` shape — headers skipped, `- id` and `* id (default)` read, the starred one is the default', () => {
  const m = parseModels(LIVE)
  assert.deepEqual(m.map((x) => x.id), ['default', 'grok-4.7', 'grok-4.6', 'composer-2.5', 'claude-opus-5-5', 'gpt-5.5'])
  assert.deepEqual(m.filter((x) => x.isDefault).map((x) => x.id), ['grok-4.7'])
  assert.equal(m[0]!.label, 'Default')
  assert.deepEqual(parseModels('Default model: grok-4.7\n'), [{ id: 'grok-4.7', label: 'grok-4.7', isDefault: true }]) // the header alone still names the default
  assert.deepEqual(parseModels('\x1b[1mAvailable models:\x1b[0m\n  - a-1\n  - b-2 (default)\n'), [{ id: 'a-1', label: 'a-1' }, { id: 'b-2', label: 'b-2', isDefault: true }])
  assert.deepEqual(parseModels('Available models:\n  - Use --model to choose one\n- tip: try it\nplain words'), [])
  assert.deepEqual(parseModels(''), [])
  assert.deepEqual(FALLBACK_MODELS, [{ id: 'default', label: 'Default' }])
})

test('matchGrokModel: only an id grok lists is passed; `grok:` is stripped; another provider\'s id, a Claude alias, an unlisted id and `default` fall through', () => {
  const m = parseModels(LIVE)
  assert.deepEqual(matchGrokModel(m, 'grok:grok-4.6'), { model: 'grok-4.6', wanted: 'grok-4.6', fromBot: true })
  assert.deepEqual(matchGrokModel(m, 'grok-4.7'), { model: 'grok-4.7', wanted: 'grok-4.7', fromBot: true })
  assert.deepEqual(matchGrokModel(m, 'claude-opus-5-5'), { model: 'claude-opus-5-5', wanted: 'claude-opus-5-5', fromBot: true }) // grok lists it itself
  for (const w of ['anthropic:claude-sonnet-5-5', 'openai:gpt-5', 'claude-cli:opus', 'cursor:grok-4.7', 'opus', 'sonnet', 'sonnet[1m]']) assert.deepEqual([w, matchGrokModel(m, w).model, matchGrokModel(m, w).fromBot], [w, undefined, false])
  assert.equal(matchGrokModel(m, 'grok-4.7-high').model, undefined) // a Cursor id: grok lists grok-4.7, not grok-4.7-high
  assert.equal(matchGrokModel(m, 'nonesuch').model, undefined)
  assert.equal(matchGrokModel(FALLBACK_MODELS, 'grok-4.7').model, undefined)
  assert.deepEqual(matchGrokModel(m, 'default'), { wanted: 'default', fromBot: true })
  assert.deepEqual(matchGrokModel(m, undefined), { fromBot: false })
  assert.deepEqual(matchGrokModel(m, '  '), { fromBot: false })
})

test('readStatus: "Not logged in" is signed out; an email is the account', () => {
  assert.deepEqual(readStatus('Not logged in. Run `grok login`.'), { signedIn: false })
  assert.deepEqual(readStatus('\x1b[32m✓\x1b[0m Logged in as dev@example.test'), { signedIn: true, account: 'dev@example.test' })
  assert.deepEqual(readStatus('Logged in'), { signedIn: true })
})

// ---- engine words, ids, registration ----
test('the engine is `grok` in the plugin `grok-cli`: its own word, label and flags; cursor stays cursor-cli; the removed-engine cleanup never touches it', () => {
  for (const w of ['grok', 'Grok CLI', 'grok-cli', 'on grok']) assert.equal(readIntent({ engine: w }, 'claude-code').engine, 'grok', w)
  for (const w of ['cursor', 'Cursor CLI', 'cursor-agent']) assert.equal(readIntent({ engine: w }, 'claude-code').engine, 'cursor-cli', w)
  assert.equal(switchPhrase('continue this on grok')?.engine, 'grok')
  assert.ok(CODE_ENGINES.includes('grok') && CODE_ENGINE_LABELS.grok === 'Grok')
  assert.equal(knownEngine('grok'), 'grok')
  assert.equal(knownEngine('cursor'), 'cursor') // the Cursor SDK engine (P101) is its own engine next to cursor-cli
  assert.equal(engineShipsItself('grok'), false)
  assert.equal(grokPlugin.id, 'grok-cli')
  const e = registeredEngine('grok')!
  assert.deepEqual([e.id, e.enforcesAsk, e.attendedOnly, e.shipsItself, e.runsRemote, e.remoteBin], ['grok', false, true, false, true, 'grok'])
  assert.equal(engineFor({ engine: 'grok' }), e)
})

test('the agents migration strips the cut ids `cursor` and `codex` but keeps `grok-cli`, and keeps a Bot\'s grok engine and coding model', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []).filter((p) => p !== 'grok-cli'), 'grok-cli'], codingEngine: 'grok', codingModel: 'grok-4.6' })
    const raw = ctx.db.prepare('SELECT data FROM agents WHERE id = ?').get(main.id) as { data: string }
    const row = JSON.parse(raw.data) as { plugins: string[] }
    row.plugins = [...row.plugins, 'cursor', 'codex']
    ctx.db.prepare('UPDATE agents SET data = ? WHERE id = ?').run(JSON.stringify(row), main.id)
    agents.migrate!(ctx)
    const bot = ctx.agents.get(main.id)!
    assert.ok(bot.plugins!.includes('grok-cli') && !bot.plugins!.includes('cursor') && !bot.plugins!.includes('codex'))
    assert.equal(bot.codingEngine, 'grok')
    assert.equal(bot.codingModel, 'grok-4.6')
    assert.equal(pickEngine(ctx, main.id), 'grok') // installed (the fake) and on
    ctx.agents.update(main.id, { codingModel: '' })
    assert.equal(ctx.agents.get(main.id)!.codingModel, undefined) // '' clears it, like codingEngine
  } finally { cleanup() }
})

test('the Bot\'s codingModel rides the agent API like codingEngine: set on create or patch, \'\' clears it, a paired device cannot set it', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
    const api = async (method: string, p: string, body?: unknown) => { const r = await app.request(p, { method, headers: H, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: r.status, json: await r.json().catch(() => null) as Record<string, any> | null } }
    const made = await api('POST', '/api/agents', { name: 'Coder', codingEngine: 'grok', codingModel: 'grok-4.6' })
    assert.equal(made.status, 201, JSON.stringify(made.json))
    const id = made.json!.id as string
    assert.deepEqual([ctx.agents.get(id)!.codingEngine, ctx.agents.get(id)!.codingModel], ['grok', 'grok-4.6'])
    assert.equal((await api('PATCH', `/api/agents/${id}`, { codingEngine: 'cursor-cli', codingModel: 'grok-4.7-high' })).status, 200)
    assert.deepEqual([ctx.agents.get(id)!.codingEngine, ctx.agents.get(id)!.codingModel], ['cursor-cli', 'grok-4.7-high'])
    assert.equal((await api('PATCH', `/api/agents/${id}`, { codingModel: '' })).status, 200)
    assert.equal(ctx.agents.get(id)!.codingModel, undefined)
    assert.equal(ctx.agents.get(id)!.codingEngine, 'cursor-cli')
    assert.equal((await api('PATCH', `/api/agents/${id}`, { codingModel: 'x'.repeat(200) })).status, 400)
  } finally { cleanup() }
})

// ---- install and sign-in ----
test('not installed: admit and status say how to install it', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const saved = process.env[TEST_BIN]
  process.env[TEST_BIN] = '/nonexistent/grok'
  try {
    assert.equal(resolveGrok(), undefined)
    assert.throws(() => engineFor({ engine: 'grok' })!.admit(ctx), (e: Error) => e.message === NOT_INSTALLED)
    assert.match(NOT_INSTALLED, /not installed/)
    assert.match(NOT_INSTALLED, /curl -fsSL https:\/\/x\.ai\/cli\/install\.sh \| bash/)
    assert.match(NOT_INSTALLED, /grok login/)
    const s = await grokStatus(ctx, true)
    assert.equal(s.state, 'not_installed')
    assert.equal(s.hint, NOT_INSTALLED)
    assert.equal((await engineFor({ engine: 'grok' })!.status!(ctx)).ready, false)
  } finally { process.env[TEST_BIN] = saved; cleanup() }
})

test('status: signed in shows version, account and the CLI\'s models (the default marked); signed out says to log in', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const s = await grokStatus(ctx, true)
    assert.equal(s.state, 'ready')
    assert.equal(s.version, '2.0.15')
    assert.equal(s.account, 'dev@example.test')
    assert.deepEqual(s.models.map((m) => m.id), ['default', 'grok-4.7', 'grok-4.6', 'claude-opus-5-5'])
    const view = await engineFor({ engine: 'grok' })!.status!(ctx)
    assert.equal(view.ready, true)
    assert.deepEqual(view.models.filter((m) => m.isDefault).map((m) => m.id), ['grok-4.7'])
    engineFor({ engine: 'grok' })!.admit(ctx)
    process.env.FAKE_GROK_AUTH = 'none'
    const out = await grokStatus(ctx, true)
    assert.equal(out.state, 'signed_out')
    assert.equal(out.hint, SIGNED_OUT)
    assert.equal((await engineFor({ engine: 'grok' })!.status!(ctx)).ready, false)
  } finally { cleanup() }
})

test('env: no API key of any kind reaches the CLI; grok\'s own home and the auto-updater switch are set', () => {
  const e = grokEnv({ PATH: '/bin', XAI_API_KEY: 'x', CURSOR_API_KEY: 'y', GROK_API_KEY: 'z', GROK_SOMETHING: 'q', GROK_HOME: '/h/.grok', HOME: '/h' })
  assert.ok(!('XAI_API_KEY' in e) && !('CURSOR_API_KEY' in e) && !('GROK_API_KEY' in e) && !('GROK_SOMETHING' in e))
  assert.equal(e.GROK_DISABLE_AUTOUPDATER, '1')
  assert.equal(e.GROK_HOME, path.join(home, 'grok')) // the test seam gives it its own
})

// ---- the engine, end to end through the fake binary ----
class Prompts implements AsyncIterable<SDKUserMessage> {
  private q: SDKUserMessage[] = []
  private w: ((r: IteratorResult<SDKUserMessage>) => void)[] = []
  private done = false
  say(t: string): void { const m = { type: 'user', message: { role: 'user', content: t }, parent_tool_use_id: null, session_id: '' } as unknown as SDKUserMessage; const w = this.w.shift(); if (w) w({ value: m, done: false }); else this.q.push(m) }
  end(): void { this.done = true; for (const w of this.w.splice(0)) w({ value: undefined, done: true }) }
  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> { return { next: () => (this.q.length ? Promise.resolve({ value: this.q.shift()!, done: false }) : this.done ? Promise.resolve({ value: undefined, done: true }) : new Promise((r) => this.w.push(r))) } }
}
type Ctx = ReturnType<typeof makeCtx>['ctx']
const recOf = (ctx: Ctx, extra: Partial<Rec> = {}): Rec => ({ id: 'gs1', agentId: ctx.agents.ensureMain().id, cwd: work, engine: 'grok', ...extra }) as unknown as Rec
/** Everything up to and including the next result. */
async function turn(q: AsyncIterator<SDKMessage>): Promise<Record<string, any>[]> {
  const got: Record<string, any>[] = []
  for (;;) { const r = await q.next(); if (r.done) return got; got.push(r.value as Record<string, any>); if (r.value.type === 'result') return got }
}
const start = (ctx: Ctx, rec: Rec, extra: Record<string, unknown> = {}) => {
  const p = new Prompts()
  const stderr: string[] = []
  const q = grokQuery(ctx, rec, { prompt: p, options: { cwd: rec.cwd, stderr: (d: string) => stderr.push(d), env: process.env as Record<string, string>, ...extra } as never })
  return { p, q, stderr }
}

test('query: one turn is one process in the session folder; messages arrive SDK-shaped; the next turn resumes the captured session id; no key, no yolo', async () => {
  process.env.XAI_API_KEY = 'must-not-arrive'
  process.env.CURSOR_API_KEY = 'must-not-arrive'
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const rec = recOf(ctx)
  const { p, q } = start(ctx, rec, { model: 'grok-4.6' })
  try {
    p.say('read the readme and update the note')
    const one = await turn(q)
    assert.deepEqual([one[0]!.type, one.at(-1)!.type], ['system', 'result'])
    assert.equal(one[0]!.subtype, 'init')
    assert.equal(one[0]!.session_id, 'sess-synthetic-1') // the fake stamps its own id on every line
    assert.equal(one.at(-1)!.subtype, 'success')
    assert.ok(one.some((m) => m.type === 'assistant' && blocks(m)[0]!.name === 'Write'))
    p.say('and again, please')
    assert.equal((await turn(q)).at(-1)!.subtype, 'success')
    const r = runs()
    assert.equal(r.length, 2)
    assert.equal(fs.realpathSync(r[0]!.cwd), fs.realpathSync(work))
    assert.deepEqual(r[0]!.argv.slice(0, 3), ['-p', '--output-format', 'streaming-messages-json'])
    assert.equal(r[0]!.argv[r[0]!.argv.indexOf('--model') + 1], 'grok-4.6')
    assert.ok(!r[0]!.argv.includes('--resume'), 'a first turn starts a new session')
    assert.equal(r[1]!.argv[r[1]!.argv.indexOf('--resume') + 1], 'sess-synthetic-1')
    assert.ok(r.every((x) => x.argv.includes('--allow') && x.argv.includes(EDIT_ALLOW) && !x.argv.includes('--always-approve') && !x.argv.includes('--yolo')), 'edits in the folder, no yolo without Skip permissions')
    assert.ok(r.every((x) => !x.apiKey), 'no API key reaches the CLI')
    assert.ok(r.every((x) => x.autoupdate === '1'))
    assert.equal(r[0]!.argv.at(-1), 'read the readme and update the note')
    assert.equal(r[0]!.argv.at(-2), '--')
  } finally { p.end(); await q.return?.(); cleanup(); delete process.env.XAI_API_KEY; delete process.env.CURSOR_API_KEY }
})

test('query: the model is the start\'s own, else the Bot\'s coding model, else its chat model — and only one grok lists (a Cursor id, a Claude alias and an unlisted id pass nothing)', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const rec = recOf(ctx)
  const bot = ctx.agents.ensureMain().id
  const model = async (o: { start?: string; coding?: string; chat?: string }): Promise<string | undefined> => {
    fs.rmSync(logFile, { force: true })
    ctx.agents.update(bot, { codingModel: o.coding ?? '', ...(o.chat ? { model: o.chat } : {}) })
    const a = start(ctx, rec, o.start ? { model: o.start } : {})
    a.p.say('go')
    await turn(a.q)
    a.p.end(); await a.q.return?.()
    const argv = runs()[0]!.argv
    return argv.includes('--model') ? argv[argv.indexOf('--model') + 1] : undefined
  }
  try {
    assert.equal(await model({ coding: 'grok-4.6' }), 'grok-4.6')
    assert.equal(await model({ start: 'grok-4.7', coding: 'grok-4.6' }), 'grok-4.7')
    assert.equal(await model({ coding: 'grok-4.7-high' }), undefined) // a Cursor id: grok's list has grok-4.7, not grok-4.7-high
    assert.equal(await model({ coding: 'opus' }), undefined)
    assert.equal(await model({ coding: 'cursor:grok-4.6' }), undefined)
    assert.equal(await model({ coding: 'grok:grok-4.6' }), 'grok-4.6')
    assert.equal(await model({}), undefined)
  } finally { cleanup() }
})

test('accessOf: skip and bypass force; ask, review and plan are read-only; no mode and act are the normal path', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    assert.equal(accessOf(recOf(ctx), {}), 'default')
    assert.equal(accessOf(recOf(ctx, { startMode: 'act' }), {}), 'default')
    assert.equal(accessOf(recOf(ctx, { startMode: 'ask' }), {}), 'ask')
    assert.equal(accessOf(recOf(ctx, { startMode: 'review' }), {}), 'ask')
    assert.equal(accessOf(recOf(ctx), { permissionMode: 'plan' }), 'ask')
    assert.equal(accessOf(recOf(ctx, { startMode: 'skip' }), {}), 'force')
    assert.equal(accessOf(recOf(ctx), { permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true }), 'force')
    assert.equal(accessOf(recOf(ctx), { permissionMode: 'bypassPermissions' }), 'default')
  } finally { cleanup() }
})

test('query: ask mode denies edits; only Skip permissions passes --always-approve', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const one = async (extra: Partial<Rec>): Promise<string[]> => {
    fs.rmSync(logFile, { force: true })
    const a = start(ctx, recOf(ctx, extra))
    a.p.say('go')
    await turn(a.q)
    a.p.end(); await a.q.return?.()
    return runs()[0]!.argv
  }
  try {
    const ask = await one({ startMode: 'ask' })
    assert.equal(ask[ask.indexOf('--deny') + 1], 'Edit')
    assert.ok(!ask.includes('--always-approve') && !ask.includes('--allow'))
    const skip = await one({ startMode: 'skip' })
    assert.ok(skip.includes('--always-approve') && !skip.includes('--allow') && !skip.includes('--deny'))
  } finally { cleanup() }
})

test('query: a logged-out CLI ends the turn with the sign-in instruction; a missing binary with the install message', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    process.env.FAKE_GROK_AUTH = 'none'
    const a = start(ctx, recOf(ctx))
    a.p.say('hello')
    const r = (await turn(a.q)).at(-1)!
    assert.equal(r.subtype, 'error_during_execution')
    assert.match(String(r.errors[0]), /Not logged in/)
    assert.match(String(r.errors[0]), /grok login/)
    a.p.end(); await a.q.return?.()
    delete process.env.FAKE_GROK_AUTH
    const saved = process.env[TEST_BIN]
    process.env[TEST_BIN] = '/nonexistent/grok'
    try {
      const b = start(ctx, recOf(ctx))
      b.p.say('hello')
      assert.deepEqual((await turn(b.q)).at(-1)!.errors, [NOT_INSTALLED])
      b.p.end(); await b.q.return?.()
    } finally { process.env[TEST_BIN] = saved }
  } finally { cleanup() }
})

test('query: a call the CLI refused (it cannot ask) is one short sentence with the call named; a run that dies with no result says so in one line', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = start(ctx, recOf(ctx))
    a.p.say('REFUSE')
    const r = (await turn(a.q)).at(-1)!
    assert.equal(r.subtype, 'error_during_execution')
    const e = String(r.errors[0])
    assert.match(e, /^Grok did not run Write `\/work\/repo\/note\.txt`: a headless run cannot ask for approval\.$/)
    assert.ok(e.length <= 160 && !/[\r\n]|error/i.test(e), e)
    assert.ok(a.stderr.join('').includes('permission required'), 'the CLI\'s own line is on stderr')
    a.p.end(); await a.q.return?.()
    const b = start(ctx, recOf(ctx))
    b.p.say('LIMIT')
    const f = String((await turn(b.q)).at(-1)!.errors[0])
    assert.equal(f, 'Grok usage limit reached.')
    assert.ok(f.length <= 160 && !/[\r\n]|error/i.test(f), f)
    assert.ok(b.stderr.join('').includes('usage limit reached'), 'the CLI\'s own line is on stderr')
    b.p.end(); await b.q.return?.()
    assert.match(failure('Not signed in'), /grok login/)
    const long = `You have hit the plan limit for this period. ${'More words. '.repeat(30)}`
    assert.equal(oneLine(long), 'You have hit the plan limit for this period.')
    assert.ok(oneLine('x'.repeat(400)).length <= 160 && !/\n/.test(oneLine('a\nb')))
  } finally { cleanup() }
})

test('query: interrupt kills the process group and ends the turn as the owner\'s own stop', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const { p, q } = start(ctx, recOf(ctx))
  try {
    p.say('HOLD')
    const first = await q.next()
    assert.equal((first.value as SDKMessage).type, 'system')
    const pid = runs()[0]!.pid
    assert.ok(alive(pid))
    await q.interrupt()
    const r = (await turn(q)).at(-1)!
    assert.equal(r.subtype, 'error_during_execution')
    assert.equal(r.num_turns, 0)
    assert.equal(r.errors, undefined)
    for (let i = 0; i < 50 && alive(pid); i++) await new Promise((x) => setTimeout(x, 50))
    assert.ok(!alive(pid))
  } finally { p.end(); await q.return?.(); cleanup() }
})

test('tripwire: in every mode a call the policy would have asked about kills the group and fails the turn with one short sentence', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const asked: [string, Record<string, unknown>][] = []
  afterTheFact.needsHuman = (_c, _r, name, input) => { asked.push([name, input]); return 'a force push or hard reset' }
  try {
    for (const startMode of [undefined, 'act', 'ask', 'skip'] as const) {
      asked.length = 0
      fs.rmSync(logFile, { force: true })
      const a = start(ctx, recOf(ctx, startMode ? { startMode } : {}))
      try {
        a.p.say('TRIPWIRE')
        const r = (await turn(a.q)).at(-1)!
        assert.equal(r.subtype, 'error_during_execution', String(startMode))
        const e = String(r.errors[0])
        assert.equal(e, 'Grok stopped this turn: a force push or hard reset.')
        assert.ok(e.length <= 160 && !/[\r\n]/.test(e) && !/error/i.test(e))
        assert.deepEqual(asked, [['Bash', { command: 'git push --force origin main' }]])
        const pid = runs()[0]!.pid
        for (let i = 0; i < 50 && alive(pid); i++) await new Promise((x) => setTimeout(x, 50))
        assert.ok(!alive(pid), 'the process group is dead')
      } finally { a.p.end(); await a.q.return?.() }
    }
  } finally { cleanup() }
})

test('tripwire: a call the policy does not flag runs on', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  afterTheFact.needsHuman = () => undefined
  const a = start(ctx, recOf(ctx))
  try {
    a.p.say('anything')
    assert.equal((await turn(a.q)).at(-1)!.subtype, 'success')
  } finally { a.p.end(); await a.q.return?.(); cleanup() }
})
