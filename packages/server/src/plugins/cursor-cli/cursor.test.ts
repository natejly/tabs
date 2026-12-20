import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { CODE_ENGINE_LABELS, CODE_ENGINES, engineShipsItself, knownEngine, type CodeEngineId } from '@boathouse/protocol'
import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { afterTheFact, engineFor } from '../claude-code/engines.js'
import { readIntent, switchPhrase } from '../claude-code/intent.js'
import type { Rec } from '../claude-code/store.js'
import { buildArgs, cannotRunReadOnly } from './args.js'
import { forgetHelp, NOT_INSTALLED, parseHelp, resolveCursor, SIGNED_OUT, TEST_BIN, TEST_HOME } from './cli.js'
import './index.js' // registers the engine
import { matchCursorModel, parseModels } from './models.js'
import { newParseState, parseLine, toolUse } from './parse.js'
import { accessOf, cursorQuery } from './query.js'
import { cursorStatus, readStatus, resetStatus } from './status.js'

const FAKE = path.join(import.meta.dirname, 'fakecursor.mjs')
let home: string
let work: string
let logFile: string
const runs = (): { argv: string[]; cwd: string; pid: number; apiKey: boolean; home: string }[] => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const alive = (p: number): boolean => { try { process.kill(p, 0); return true } catch { return false } }

before(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-home-'))
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-work-'))
  logFile = path.join(home, 'fake.log')
  Object.assign(process.env, { [TEST_BIN]: FAKE, [TEST_HOME]: home, FAKE_CURSOR_LOG: logFile })
})
beforeEach(() => { fs.rmSync(logFile, { force: true }); resetStatus(); forgetHelp(); delete process.env.FAKE_CURSOR_AUTH; delete process.env.FAKE_CURSOR_HELP })
afterEach(() => { afterTheFact.needsHuman = undefined })
after(() => {
  for (const k of [TEST_BIN, TEST_HOME, 'FAKE_CURSOR_LOG', 'FAKE_CURSOR_AUTH', 'FAKE_CURSOR_HELP', 'CURSOR_API_KEY']) delete process.env[k]
  fs.rmSync(home, { recursive: true, force: true })
  fs.rmSync(work, { recursive: true, force: true })
})

// ---- pure: stream-json -> SDK messages ----
const feed = (lines: string[], cwd = '/w/repo') => { const st = newParseState(); return { st, msgs: lines.flatMap((l) => parseLine(cwd, l, st)) } }
const blocks = (m: Record<string, any>): Record<string, any>[] => m.message.content

test('parse: init carries the chat id; assistant text, tool_use and tool_result are SDK-shaped; the user echo is dropped', () => {
  const fx = fs.readFileSync(path.join(import.meta.dirname, 'fixtures/stream.synthetic.jsonl'), 'utf8').trim().split('\n')
  assert.match(fx[0]!, /SYNTHETIC/)
  const { st, msgs } = feed(fx, '/work/repo')
  assert.equal(st.sessionId, 'chat-synthetic-1')
  assert.deepEqual(msgs.map((m) => m.type), ['system', 'assistant', 'assistant', 'user', 'assistant', 'user', 'assistant', 'result']) // notice and user echo ignored
  assert.equal(msgs[0]!.subtype, 'init')
  assert.equal(msgs[0]!.session_id, 'chat-synthetic-1')
  assert.deepEqual(blocks(msgs[1]!)[0], { type: 'text', text: "I'll read the README first." })
  assert.deepEqual(blocks(msgs[2]!)[0], { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/work/repo/README.md' } })
  assert.deepEqual(blocks(msgs[3]!)[0], { type: 'tool_result', tool_use_id: 'toolu_1', content: '# Repo\nHello\n', is_error: false })
  assert.equal(blocks(msgs[4]!)[0]!.name, 'Bash')
  assert.deepEqual(blocks(msgs[5]!)[0], { type: 'tool_result', tool_use_id: 'toolu_2', content: './nosuchchecker: command not found', is_error: true })
  const r = msgs.at(-1)!
  assert.equal(r.subtype, 'success')
  assert.equal(r.result, 'The README says Hello; the checker does not exist.')
  assert.equal(r.duration_ms, 1234)
  assert.ok(st.done)
})

test('parse: real captures of a text turn, its --resume turn (same chat id) and an edit outside the folder (a started row, no result: the run was killed)', () => {
  const load = (n: string) => feed(fs.readFileSync(path.join(import.meta.dirname, `fixtures/${n}.jsonl`), 'utf8').trim().split('\n'), '/tmp/x')
  const one = load('stream.live.turn1'), two = load('stream.live.turn2-resumed')
  assert.ok(one.st.sessionId && one.st.sessionId === two.st.sessionId)
  assert.equal(one.msgs.at(-1)!.result, 'PINEAPPLE')
  assert.equal(two.msgs.at(-1)!.result, 'PINEAPPLE')
  const out = load('stream.live.edit-outside-killed')
  assert.equal(out.st.done, false)
  const row = out.msgs.flatMap((m) => (m.type === 'assistant' ? blocks(m) : [])).find((b) => b.type === 'tool_use')!
  assert.equal(row.name, 'Edit')
  assert.match(row.input.file_path, /\/outside\/x\.txt$/)
})

test('parse: a failed run is an error result; usage is read when present and never required', () => {
  const bad = feed(['{"type":"result","subtype":"error","is_error":true,"result":"Usage limit reached","session_id":"s"}']).msgs[0]!
  assert.equal(bad.subtype, 'error_during_execution')
  assert.deepEqual(bad.errors, ['Usage limit reached'])
  const withUsage = feed(['{"type":"result","subtype":"success","result":"ok","usage":{"inputTokens":10,"outputTokens":5},"session_id":"s"}']).msgs[0]!
  assert.deepEqual(withUsage.usage, { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })
  assert.deepEqual(feed(['{"type":"result","subtype":"success","result":"ok"}']).msgs[0]!.usage, {})
})

test('parse: unknown events, bad lines and unknown tool kinds never throw; a rejected call is an error row; thinking is flushed whole', () => {
  const { msgs } = feed([
    '{"type":"brand_new_event","x":1}', 'not json', '', '[1,2]', '{"type":"tool_call","subtype":"started"}', '{"type":"tool_call","subtype":"started","call_id":"c","tool_call":{}}',
    '{"type":"tool_call","subtype":"started","call_id":"u1","tool_call":{"fooBarToolCall":{"args":{"a":1}}}}',
    '{"type":"tool_call","subtype":"completed","call_id":"u1","tool_call":{"fooBarToolCall":{"args":{"a":1},"result":{"success":{"x":2}}}}}',
    '{"type":"tool_call","subtype":"completed","call_id":"g1","tool_call":{"function":{"name":"mcp_thing","arguments":"{\\"q\\":\\"z\\"}"}}}',
    '{"type":"tool_call","subtype":"completed","call_id":"r1","tool_call":{"shellToolCall":{"args":{"command":"rm -rf x"},"result":{"rejected":{"command":"rm -rf x","reason":"not allowed"}}}}}',
    '{"type":"thinking","subtype":"delta","text":"hm"}', '{"type":"thinking","subtype":"delta","text":"mm"}', '{"type":"thinking","subtype":"completed"}',
  ])
  const uses = msgs.filter((m) => m.type === 'assistant').flatMap(blocks).filter((b) => b.type === 'tool_use')
  assert.deepEqual(uses.map((u) => [u.id, u.name]), [['u1', 'mcp__cursor__fooBar'], ['g1', 'mcp__cursor__mcp_thing'], ['r1', 'Bash']])
  assert.deepEqual(uses[1]!.input, { q: 'z' })
  const results = msgs.filter((m) => m.type === 'user').flatMap(blocks)
  assert.equal(results.find((r) => r.tool_use_id === 'r1')!.is_error, true)
  assert.match(results.find((r) => r.tool_use_id === 'r1')!.content, /rejected.*not allowed/)
  assert.equal(results.find((r) => r.tool_use_id === 'u1')!.is_error, false)
  assert.deepEqual(blocks(msgs.at(-1)!)[0], { type: 'thinking', thinking: 'hmmm' })
})

test('toolUse: tool kinds map to Claude tool names; delete is an rm of the absolute path; a shell elsewhere says where', () => {
  const t = (k: string, a: unknown) => toolUse('/w/repo', k, a)
  assert.deepEqual(t('write', { path: 'a.txt', fileText: 'hi' }), { name: 'Write', input: { file_path: '/w/repo/a.txt', content: 'hi' } })
  assert.equal(t('edit', { path: '../b.txt' }).name, 'Edit')
  assert.equal(t('edit', { path: '../b.txt' }).input.file_path, '/w/b.txt')
  assert.deepEqual(t('delete', { path: 'c.txt' }), { name: 'Bash', input: { command: 'rm /w/repo/c.txt' } })
  assert.equal(t('shell', { command: 'ls', workingDirectory: '/etc' }).input.command, 'cd /etc && ls')
  assert.equal(t('shell', { command: 'ls', workingDirectory: '/w/repo' }).input.command, 'ls')
  assert.deepEqual([t('grep', { pattern: 'x' }).name, t('glob', { globPattern: '*.ts' }).name, t('ls', { path: '.' }).name], ['Grep', 'Glob', 'LS'])
  assert.deepEqual(t('todo', { todos: [{ content: 'a', status: 'TODO_STATUS_COMPLETED' }, { content: 'b', status: 'in_progress' }, { content: 'c', status: 'pending' }] }).input.todos, [{ content: 'a', activeForm: 'a', status: 'completed' }, { content: 'b', activeForm: 'b', status: 'in_progress' }, { content: 'c', activeForm: 'c', status: 'pending' }])
  assert.equal(t('read', null).name, 'Read') // odd args never throw
})

// ---- pure: argv, help, models ----
test('buildArgs: model and resume go through; force only when asked; trust and workspace only when help lists them; the prompt follows --', () => {
  const help = parseHelp('  --force\n  --trust\n  --workspace <p>')
  assert.deepEqual(buildArgs({ prompt: '-x hi', cwd: '/w', help }), ['-p', '--output-format', 'stream-json', '--trust', '--workspace', '/w', '--', '-x hi'])
  assert.deepEqual(buildArgs({ prompt: 'p', cwd: '/w', help, model: 'gpt-5', resumeId: 'c1' }), ['-p', '--output-format', 'stream-json', '--trust', '--workspace', '/w', '--model', 'gpt-5', '--resume', 'c1', '--', 'p'])
  assert.ok(!buildArgs({ prompt: 'p', cwd: '/w', help }).includes('--force'))
  assert.ok(buildArgs({ prompt: 'p', cwd: '/w', help, access: 'force' }).includes('--force'))
  const old = parseHelp('  --yolo  Alias for --force-ish\n  --model')
  assert.deepEqual(old, { trust: false, workspace: false, force: false, yolo: true, mode: false, approveMcps: false }) // "--force" only appears in the alias's description
})

test('parseHelp: only a flag listed as an option counts', () => {
  assert.deepEqual(parseHelp('Options:\n  --yolo  Alias for the other one\n  --model <m>'), { trust: false, workspace: false, force: false, yolo: true, mode: false, approveMcps: false })
  assert.deepEqual(parseHelp('  -f, --force  Force allow\n  --mode <mode>  plan | ask\n  -p, --print'), { trust: false, workspace: false, force: true, yolo: false, mode: true, approveMcps: false })
})

test('buildArgs: with an old help force becomes --yolo, and with neither it is dropped; unknown help passes the documented flags', () => {
  const yolo = { trust: false, workspace: false, force: false, yolo: true, mode: false, approveMcps: false }
  assert.ok(buildArgs({ prompt: 'p', cwd: '/w', help: yolo, access: 'force' }).includes('--yolo'))
  assert.ok(!buildArgs({ prompt: 'p', cwd: '/w', help: { ...yolo, yolo: false }, access: 'force' }).some((a) => /force|yolo/.test(a)))
  const unknown = buildArgs({ prompt: 'p', cwd: '/w', access: 'force' })
  assert.ok(unknown.includes('--force') && !unknown.includes('--trust') && !unknown.includes('--workspace'))
})

test('buildArgs: ask is --mode ask; the default and force carry no --mode; a CLI with no --mode cannot be run read-only', () => {
  const help = parseHelp('  --mode <mode>\n  --force\n  --trust')
  const ask = buildArgs({ prompt: 'p', cwd: '/w', help, access: 'ask' })
  assert.deepEqual(ask.slice(0, 5), ['-p', '--output-format', 'stream-json', '--trust', '--mode'])
  assert.equal(ask[ask.indexOf('--mode') + 1], 'ask')
  for (const access of ['default', 'force', undefined] as const) assert.ok(!buildArgs({ prompt: 'p', cwd: '/w', help, access }).includes('--mode'), String(access))
  assert.ok(!buildArgs({ prompt: 'p', cwd: '/w', help }).some((a) => /force|yolo/.test(a)), 'the default passes no force')
  assert.ok(buildArgs({ prompt: 'p', cwd: '/w', access: 'ask' }).includes('--mode'), 'help unknown: the documented flag')
  assert.equal(cannotRunReadOnly(parseHelp('  --force'), 'ask'), true)
  assert.equal(cannotRunReadOnly(parseHelp('  --force'), 'default'), false)
  assert.equal(cannotRunReadOnly(parseHelp('  --force'), 'force'), false)
  assert.equal(cannotRunReadOnly(undefined, 'ask'), false)
})

test('parse: a REAL capture (cursor-agent 2026.12.02) maps the same way: read row, usage keys, an applied edit and a rejected shell command', () => {
  const read = feed(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/stream.live.read.jsonl'), 'utf8').trim().split('\n'), '/tmp/x')
  assert.deepEqual(read.msgs.map((m) => m.type), ['system', 'assistant', 'user', 'assistant', 'result'])
  assert.equal(read.msgs[1]!.message && blocks(read.msgs[1]!)[0]!.name, 'Read')
  assert.equal(blocks(read.msgs[2]!)[0]!.content, '# Live\nHello from the live probe\n')
  assert.deepEqual(read.msgs.at(-1)!.usage, { input_tokens: 9963, output_tokens: 154, cache_read_input_tokens: 18126, cache_creation_input_tokens: 0 })
  const write = feed(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/stream.live.write.jsonl'), 'utf8').trim().split('\n'), '/tmp/x')
  const rows = write.msgs.filter((m) => m.type === 'assistant').flatMap(blocks).filter((b) => b.type === 'tool_use')
  assert.deepEqual(rows.map((r) => r.name), ['Edit', 'Bash'])
  assert.equal(rows[0]!.input.new_string, 'hi\n')
  const res = write.msgs.filter((m) => m.type === 'user').flatMap(blocks)
  assert.equal(res[0]!.is_error, false)
  assert.equal(res[1]!.is_error, true)
  assert.match(res[1]!.content, /rejected/)
})

test('parseModels: lines with a label, JSON, headers and tips skipped; matchCursorModel keeps the CLI list and drops foreign ids', () => {
  const m = parseModels('Available models\n\nauto - Auto (default)\nsonnet-4 - Claude 4 Sonnet\n  gpt-5  GPT-5\nTip: use --model <id>\n')
  assert.deepEqual(m, [{ id: 'auto', label: 'Auto', isDefault: true }, { id: 'sonnet-4', label: 'Claude 4 Sonnet' }, { id: 'gpt-5', label: 'GPT-5' }])
  assert.deepEqual(parseModels('["a-1",{"id":"b-2","displayName":"B"}]').map((x) => x.id), ['a-1', 'b-2'])
  assert.deepEqual(parseModels('garbage words only'), [])
  assert.deepEqual(matchCursorModel(m, 'cursor:gpt-5'), { model: 'gpt-5', wanted: 'gpt-5', fromBot: true })
  assert.equal(matchCursorModel(m, 'anthropic:claude-sonnet-5-5').model, undefined)
  assert.equal(matchCursorModel(m, 'sonnet').fromBot, false)
  assert.equal(matchCursorModel(m, 'openai:gpt-5').model, undefined)
  assert.equal(matchCursorModel(m, 'nonesuch').model, undefined)
  assert.equal(matchCursorModel(m, 'auto').model, undefined)
  assert.equal(matchCursorModel([], 'gpt-5').model, 'gpt-5') // no list yet: a plain id goes through
  assert.deepEqual(matchCursorModel(m, undefined), { fromBot: false })
})

test('readStatus: "Not logged in" is signed out; an email is the account', () => {
  assert.deepEqual(readStatus('Not logged in'), { signedIn: false })
  assert.deepEqual(readStatus('\x1b[32m✓\x1b[0m Logged in as dev@example.test'), { signedIn: true, account: 'dev@example.test' })
  assert.deepEqual(readStatus('Logged in'), { signedIn: true })
})

// ---- engine words and ids ----
test('engine words: cursor, cursor cli and cursor-agent pick cursor-cli; the older words keep working; opencode is an Other agent', () => {
  for (const w of ['cursor', 'Cursor CLI', 'cursor-agent', 'cursor agent', 'on cursor']) assert.equal(readIntent({ engine: w }, 'claude-code').engine, 'cursor-cli', w)
  assert.equal(readIntent({ engine: 'codex' }, 'claude-code').engine, 'codex')
  assert.equal(readIntent({ engine: 'chatgpt' }, 'claude-code').engine, 'codex')
  assert.equal(readIntent({ engine: 'claude code' }, 'codex').engine, 'claude-code')
  assert.equal(readIntent({ engine: 'opencode' }, 'claude-code').engine, 'acp') // OpenCode is an Other agent preset now (the acp engine came back)
  assert.equal(switchPhrase('continue this on cursor')?.engine, 'cursor')
  assert.ok(CODE_ENGINES.includes('cursor-cli' as CodeEngineId) && CODE_ENGINE_LABELS['cursor-cli'] === 'Cursor')
  assert.equal(knownEngine('cursor-cli'), 'cursor-cli')
  assert.equal(knownEngine('cursor'), 'cursor') // the Cursor SDK engine (P101) is its own engine next to cursor-cli
  assert.equal(knownEngine('cursor-engine'), undefined)
  assert.equal(engineShipsItself('cursor-cli'), false)
})

// ---- install and sign-in ----
test('not installed: admit and status say how to install it', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const saved = process.env[TEST_BIN]
  process.env[TEST_BIN] = '/nonexistent/cursor-agent'
  try {
    assert.equal(resolveCursor(), undefined)
    assert.throws(() => engineFor({ engine: 'cursor-cli' })!.admit(ctx), (e: Error) => e.message === NOT_INSTALLED)
    assert.match(NOT_INSTALLED, /curl https:\/\/cursor\.com\/install -fsS \| bash/)
    assert.match(NOT_INSTALLED, /cursor-agent login/)
    const s = await cursorStatus(ctx, true)
    assert.equal(s.state, 'not_installed')
    assert.equal(s.hint, NOT_INSTALLED)
    assert.equal((await engineFor({ engine: 'cursor-cli' })!.status!(ctx)).ready, false)
  } finally { process.env[TEST_BIN] = saved; cleanup() }
})

test('status: signed in shows version, account and the CLI\'s models; signed out says to log in', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const s = await cursorStatus(ctx, true)
    assert.equal(s.state, 'ready')
    assert.equal(s.version, '2025.09.12-fake')
    assert.equal(s.account, 'dev@example.test')
    assert.deepEqual(s.models.map((m) => m.id), ['auto', 'sonnet-4', 'gpt-5'])
    engineFor({ engine: 'cursor-cli' })!.admit(ctx)
    process.env.FAKE_CURSOR_AUTH = 'none'
    const out = await cursorStatus(ctx, true)
    assert.equal(out.state, 'signed_out')
    assert.equal(out.hint, SIGNED_OUT)
    assert.equal((await engineFor({ engine: 'cursor-cli' })!.status!(ctx)).ready, false)
  } finally { cleanup() }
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
const recOf = (ctx: ReturnType<typeof makeCtx>['ctx'], extra: Partial<Rec> = {}): Rec => ({ id: 'cs1', agentId: ctx.agents.ensureMain().id, cwd: work, engine: 'cursor-cli', ...extra }) as unknown as Rec
/** Everything up to and including the next result. */
async function turn(q: AsyncIterator<SDKMessage>): Promise<Record<string, any>[]> {
  const got: Record<string, any>[] = []
  for (;;) { const r = await q.next(); if (r.done) return got; got.push(r.value as Record<string, any>); if (r.value.type === 'result') return got }
}
const start = (ctx: ReturnType<typeof makeCtx>['ctx'], rec: Rec, extra: Record<string, unknown> = {}) => {
  const p = new Prompts()
  const stderr: string[] = []
  const q = cursorQuery(ctx, rec, { prompt: p, options: { cwd: rec.cwd, stderr: (d: string) => stderr.push(d), env: process.env as Record<string, string>, ...extra } as never })
  return { p, q, stderr }
}

test('query: one turn is one process in the session folder; messages arrive SDK-shaped; the next turn resumes the captured chat id', async () => {
  process.env.CURSOR_API_KEY = 'must-not-arrive'
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const rec = recOf(ctx)
  const { p, q } = start(ctx, rec, { model: 'gpt-5' })
  try {
    p.say('read the readme and run the checker')
    const one = await turn(q)
    assert.deepEqual(one.map((m) => m.type), ['system', 'assistant', 'user', 'assistant', 'result']) // the default fixture is a real capture
    assert.equal(one[0]!.subtype, 'init')
    assert.equal(one[0]!.session_id, 'chat-synthetic-1') // the fake stamps its own chat id on every line
    assert.equal(one.at(-1)!.subtype, 'success')
    p.say('and again, please')
    const two = await turn(q)
    assert.equal(two.at(-1)!.subtype, 'success')
    const r = runs()
    assert.equal(r.length, 2)
    assert.equal(fs.realpathSync(r[0]!.cwd), fs.realpathSync(work))
    assert.deepEqual(r[0]!.argv.slice(0, 3), ['-p', '--output-format', 'stream-json'])
    assert.ok(r[0]!.argv.includes('--model') && r[0]!.argv.includes('gpt-5'))
    assert.ok(!r[0]!.argv.includes('--resume'), 'a first turn starts a new chat')
    assert.equal(r[1]!.argv[r[1]!.argv.indexOf('--resume') + 1], 'chat-synthetic-1')
    assert.ok(!r.some((x) => x.argv.includes('--force')), 'no force without Skip permissions')
    assert.ok(r.every((x) => !x.argv.includes('--mode')), 'no mode: Cursor\'s own print-mode default, edits apply')
    assert.ok(r.every((x) => !x.apiKey), 'CURSOR_API_KEY never reaches the CLI')
    assert.equal(r[0]!.argv.at(-1), 'read the readme and run the checker')
    assert.equal(r[0]!.argv.at(-2), '--')
  } finally { p.end(); await q.return?.(); cleanup(); delete process.env.CURSOR_API_KEY }
})

test('query: the model is the start\'s own, else the Bot\'s coding model, else its chat model, and only one Cursor lists', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const rec = recOf(ctx)
  const bot = ctx.agents.ensureMain().id
  const model = async (o: { start?: string; coding?: string }): Promise<string | undefined> => {
    fs.rmSync(logFile, { force: true })
    ctx.agents.update(bot, { codingModel: o.coding ?? '' })
    const a = start(ctx, rec, o.start ? { model: o.start } : {})
    a.p.say('go')
    await turn(a.q)
    a.p.end(); await a.q.return?.()
    const argv = runs()[0]!.argv
    return argv.includes('--model') ? argv[argv.indexOf('--model') + 1] : undefined
  }
  try {
    assert.equal(await model({ coding: 'gpt-5' }), 'gpt-5')
    assert.equal(await model({ start: 'sonnet-4', coding: 'gpt-5' }), 'sonnet-4')
    assert.equal(await model({ coding: 'grok-4.7-high' }), undefined) // not in this CLI's list
    assert.equal(await model({}), undefined)
  } finally { cleanup() }
})

test('query: a record that already has a Cursor chat id (a restart) resumes it on the first turn', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const { p, q } = start(ctx, recOf(ctx), { resume: 'chat-old' })
  try {
    p.say('hello')
    await turn(q)
    assert.equal(runs()[0]!.argv[runs()[0]!.argv.indexOf('--resume') + 1], 'chat-old')
  } finally { p.end(); await q.return?.(); cleanup() }
})

test('accessOf: skip and bypass force; ask, review and plan are read-only; no mode and act are Cursor\'s default', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    assert.equal(accessOf(recOf(ctx), {}), 'default')
    assert.equal(accessOf(recOf(ctx, { startMode: 'act' }), {}), 'default')
    assert.equal(accessOf(recOf(ctx, { startMode: 'ask' }), {}), 'ask')
    assert.equal(accessOf(recOf(ctx, { startMode: 'review' }), {}), 'ask')
    assert.equal(accessOf(recOf(ctx), { permissionMode: 'plan' }), 'ask')
    assert.equal(accessOf(recOf(ctx, { startMode: 'skip' }), {}), 'force')
    assert.equal(accessOf(recOf(ctx), { permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true }), 'force')
    assert.equal(accessOf(recOf(ctx), { permissionMode: 'bypassPermissions' }), 'default') // the SDK's own guard needs both
  } finally { cleanup() }
})

test('query: ask mode passes --mode ask, skip passes --force and no --mode; trust and workspace only when this CLI version lists them', async () => {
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
    assert.equal(ask[ask.indexOf('--mode') + 1], 'ask')
    assert.ok(!ask.includes('--force'))
    const skip = await one({ startMode: 'skip' })
    assert.ok(skip.includes('--force') && skip.includes('--trust') && skip.includes('--workspace') && !skip.includes('--mode'))
    assert.equal(skip[skip.indexOf('--workspace') + 1], work)
    forgetHelp(); process.env.FAKE_CURSOR_HELP = 'old'
    const old = await one({ startMode: 'skip' })
    assert.ok(old.includes('--yolo') && !old.includes('--force') && !old.includes('--trust') && !old.includes('--workspace') && !old.includes('--mode'), old.join(' '))
  } finally { cleanup() }
})

test('query: a CLI with no read-only mode is refused for a read-only session before anything runs, but runs the default one', async () => {
  process.env.FAKE_CURSOR_HELP = 'nomode'
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const a = start(ctx, recOf(ctx, { startMode: 'ask' }))
  const b = start(ctx, recOf(ctx))
  try {
    a.p.say('hello')
    const r = (await turn(a.q)).at(-1)!
    assert.equal(r.subtype, 'error_during_execution')
    assert.match(String(r.errors[0]), /no read-only mode/)
    assert.equal(runs().length, 0, 'the CLI was never started')
    b.p.say('hello')
    assert.equal((await turn(b.q)).at(-1)!.subtype, 'success')
    assert.equal(runs().length, 1)
  } finally { a.p.end(); b.p.end(); await a.q.return?.(); await b.q.return?.(); cleanup() }
})

test('query: a CLI that is logged out ends the turn with the sign-in instruction', async () => {
  process.env.FAKE_CURSOR_AUTH = 'none'
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const { p, q } = start(ctx, recOf(ctx))
  try {
    p.say('hello')
    const got = await turn(q)
    const r = got.at(-1)!
    assert.equal(r.type, 'result')
    assert.equal(r.subtype, 'error_during_execution')
    assert.match(String(r.errors[0]), /Not logged in/)
    assert.match(String(r.errors[0]), /cursor-agent login/)
  } finally { p.end(); await q.return?.(); cleanup() }
})

test('query: an error run (the error fixture) is a failed result with the CLI\'s message', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const { p, q } = start(ctx, recOf(ctx))
  try {
    p.say('FIXTURE: stream.error.synthetic')
    const got = await turn(q)
    const r = got.at(-1)!
    assert.equal(r.subtype, 'error_during_execution')
    assert.deepEqual(r.errors, ['Usage limit reached for this plan'])
    assert.equal(got.filter((m) => m.type === 'assistant').length, 1)
  } finally { p.end(); await q.return?.(); cleanup() }
})

test('query: a missing binary ends the turn with the install message', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const saved = process.env[TEST_BIN]
  process.env[TEST_BIN] = '/nonexistent/cursor-agent'
  const { p, q } = start(ctx, recOf(ctx))
  try {
    p.say('hello')
    const r = (await turn(q)).at(-1)!
    assert.deepEqual(r.errors, [NOT_INSTALLED])
  } finally { process.env[TEST_BIN] = saved; p.end(); await q.return?.(); cleanup() }
})

test('query: interrupt kills the process group and ends the turn as the owner\'s own stop', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const { p, q } = start(ctx, recOf(ctx))
  try {
    p.say('HOLD')
    const first = await q.next() // init: the process is up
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

test('query: a Stop that lands before the process exists ends the turn and nothing is spawned', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const { p, q } = start(ctx, recOf(ctx))
  try {
    p.say('HOLD')
    await new Promise((r) => setTimeout(r, 0)) // the turn is now inside its status and help lookups
    await q.interrupt()
    const r = (await turn(q)).at(-1)!
    assert.equal(r.subtype, 'error_during_execution')
    assert.equal(r.num_turns, 0)
    assert.equal(runs().filter((x) => x.argv.includes('HOLD')).length, 0)
  } finally { p.end(); await q.return?.(); cleanup() }
})

test('query: closing the query kills a running process', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const { p, q } = start(ctx, recOf(ctx))
  try {
    p.say('HOLD')
    await q.next()
    const pid = runs()[0]!.pid
    q.close()
    for (let i = 0; i < 50 && alive(pid); i++) await new Promise((x) => setTimeout(x, 50))
    assert.ok(!alive(pid))
  } finally { p.end(); cleanup() }
})

test('tripwire: in every mode a call the policy would have asked about kills the group and fails the turn', async () => {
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
        assert.equal(e, 'Cursor stopped this turn: a force push or hard reset.')
        assert.ok(e.includes('force push'))
        assert.ok(e.length <= 160 && !/[\r\n]/.test(e), 'one short line')
        assert.doesNotMatch(e, /error/i)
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
    a.p.say('read the readme and run the checker')
    assert.equal((await turn(a.q)).at(-1)!.subtype, 'success')
  } finally { a.p.end(); await a.q.return?.(); cleanup() }
})
