// Integration: the REAL Claude Code binary the SDK bundles (what Boathouse runs by default, cli.ts), offline, in a throwaway HOME and CLAUDE_CONFIG_DIR.
// It checks what Boathouse relies on: every flag ccopts.ts and interactive.ts pass, the management subcommands climgmt.ts runs and the JSON it parses,
// and the SDK's initialize answer that discovery (caps.ts) reads. No network, no sign-in: the binary is never asked to call a model.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, test } from 'node:test'
import { query as sdkQuery, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { folderCaps, forgetProbes } from './caps.js'
import { resolveClaudeCli } from './cli.js'
import { env as runnerEnv } from './runner.js'

const sub = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude${process.platform === 'win32' ? '.exe' : ''}`
const exe = (p: string | undefined): p is string => { try { fs.accessSync(p!, fs.constants.X_OK); return fs.statSync(p!).isFile() } catch { return false } }
/** Where cli.ts finds it (beside the SDK), else the pinned pnpm path of SDK 0.3.307 on linux-x64. */
const fromSdk = (() => { try { return createRequire(createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk')).resolve(sub) } catch { return undefined } })()
const pinned = fileURLToPath(new URL('../../../../../node_modules/.pnpm/@anthropic-ai+claude-agent-sdk-linux-x64@0.3.307/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude', import.meta.url))
const BIN = [fromSdk, pinned].find(exe)
const skip = BIN ? false : `the SDK's bundled Claude Code binary is not installed here (${sub}), so there is nothing real to run`

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-bin-'))
const HOME = path.join(tmp, 'home'), CFG = path.join(tmp, 'cfg')
fs.mkdirSync(HOME); fs.mkdirSync(CFG)
after(() => fs.rmSync(tmp, { recursive: true, force: true }))
/** No credentials, no auto-update, no telemetry: the binary only reads and writes the temp folders. */
const QUIET = { DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
const ENV = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME, CLAUDE_CONFIG_DIR: CFG, TERM: 'dumb', NO_COLOR: '1', ...QUIET }
const run = (args: string[]): Promise<{ code: number; out: string; err: string }> => new Promise((ok) => {
  const p = execFile(BIN!, args, { env: ENV, cwd: HOME, timeout: 60_000, maxBuffer: 8 << 20 }, (e, out, err) => ok({ code: e ? (typeof (e as { code?: unknown }).code === 'number' ? (e as { code: number }).code : 1) : 0, out: String(out), err: String(err) }))
  p.stdin?.end()
})
const json = (r: { out: string; err: string }, what: string): unknown => { try { return JSON.parse(r.out) } catch { assert.fail(`${what} printed no JSON: ${(r.out || r.err).slice(0, 300)}`) } }

test('the bundled binary is the one Boathouse resolves, and --version says Claude Code', { skip }, async () => {
  if (fromSdk) assert.equal(resolveClaudeCli(undefined, { shell: () => undefined, home: HOME }), fromSdk) // never the owner's own CLI: no login shell is asked
  const r = await run(['--version'])
  assert.equal(r.code, 0, r.err)
  assert.match(r.out, /Claude Code/)
  assert.match(r.out, /^\d+\.\d+\.\d+ /)
})

/** Every flag Boathouse passes on either path: ccopts.ts (sdkCcOptions extraArgs, ccArgs), interactive.ts claudeArgs, and the SDK options the CLI receives as flags. */
const FLAGS = ['--permission-mode', '--effort', '--fallback-model', '--tools', '--agent', '--setting-sources', '--add-dir', '--debug-file', '--bare', '--restricted', '--safe-mode', '--disable-slash-commands', '--plugin-dir', '--brief', '--mcp-config', '--strict-mcp-config', '--prompt-suggestions', '--autocompact', '--fork-session', '--continue', '--system-prompt', '--append-system-prompt', '--settings', '--resume', '--model']
test('--help lists every flag Boathouse passes', { skip }, async () => {
  const r = await run(['--help'])
  assert.equal(r.code, 0, r.err)
  const missing = FLAGS.filter((f) => !new RegExp(`(^|[\\s,])${f}(?=[\\s,=<\\[]|$)`, 'm').test(r.out))
  assert.deepEqual(missing, [], `flags Boathouse passes that --help does not list: ${missing.join(', ')}`)
})

test('mcp --help lists login, logout, add-json and remove (the MCP routes in climgmt.ts)', { skip }, async () => {
  const r = await run(['mcp', '--help'])
  assert.equal(r.code, 0, r.err)
  for (const c of ['login', 'logout', 'add-json', 'remove']) assert.match(r.out, new RegExp(`^\\s+${c}\\b`, 'm'), c)
})

test('plugin list --json (and plugin marketplace list --json) parse as JSON arrays', { skip }, async () => {
  for (const args of [['plugin', 'list', '--json'], ['plugin', 'marketplace', 'list', '--json']]) {
    const r = await run(args)
    assert.ok(Array.isArray(json(r, args.join(' '))), args.join(' '))
  }
})

test('agents --json (and Boathouse\'s agents --json --all) parse', { skip }, async () => {
  for (const args of [['agents', '--json'], ['agents', '--json', '--all']]) {
    const r = await run(args)
    assert.ok(Array.isArray(json(r, args.join(' '))), args.join(' '))
  }
})

test('auth status --json parses, and a fresh config folder is signed out', { skip }, async () => {
  const j = json(await run(['auth', 'status', '--json']), 'auth status --json') as { loggedIn?: unknown; configDirectory?: unknown } // exits 1 when signed out: the JSON is still the answer (climgmt parses stdout either way)
  assert.equal(j.loggedIn, false)
  assert.equal(j.configDirectory, CFG)
})

/** An input stream that never yields: the session stays open and idle, so no turn (and no model call) ever starts. */
async function* idle(): AsyncGenerator<SDKUserMessage> { await new Promise(() => {}) }
const NEEDS = /auth|log ?in|credential|api key|network|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|fetch failed|did not answer/i

test('the SDK\'s query() against this binary answers initialize offline with slash commands and models', { skip }, async (t) => {
  const ac = new AbortController()
  const q = sdkQuery({ prompt: idle(), options: { pathToClaudeCodeExecutable: BIN, cwd: HOME, abortController: ac, permissionMode: 'default', settingSources: [], env: ENV } })
  let timer: NodeJS.Timeout | undefined
  try {
    const r = await Promise.race([q.initializationResult(), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('Claude Code did not answer initialize in 45 s')), 45_000) })])
    assert.ok(r.commands.length > 0)
    for (const c of ['compact', 'init', 'code-review', 'context']) assert.ok(r.commands.some((x) => x.name === c), `slash command ${c}`)
    assert.ok(r.commands.every((x) => typeof x.name === 'string' && typeof x.description === 'string'))
    const models = r.models.map((m) => m.value)
    assert.ok(models.includes('default') && models.includes('opus'), models.join(', '))
  } catch (e) {
    if (NEEDS.test(String((e as Error).message))) return t.skip(`initialize needs network or credentials here: ${(e as Error).message.slice(0, 200)}`)
    throw e
  } finally { clearTimeout(timer); ac.abort(); try { q.close() } catch { /* gone */ } }
})

test('Boathouse\'s own discovery probe (caps.ts folderCaps) maps the real initialize answer', { skip }, async (t) => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const saved = { query: runnerEnv.query, cli: runnerEnv.resolveCli, env: Object.fromEntries(['HOME', 'CLAUDE_CONFIG_DIR', ...Object.keys(QUIET)].map((k) => [k, process.env[k]])) }
  Object.assign(process.env, { HOME, CLAUDE_CONFIG_DIR: CFG, ...QUIET }) // the probe's env is the server's own (childEnv): point it at the temp folders
  runnerEnv.query = ((p: Parameters<typeof sdkQuery>[0]) => sdkQuery(p)) as typeof sdkQuery // the real SDK, through the seam (caps.ts refuses the bare one under a unit test)
  runnerEnv.resolveCli = () => BIN
  forgetProbes()
  try {
    let caps
    try { caps = await folderCaps(ctx, HOME) } catch (e) { if (NEEDS.test(String((e as Error).message))) return t.skip(`the probe needs network or credentials here: ${(e as Error).message.slice(0, 200)}`); throw e }
    assert.equal(caps.from, 'probe')
    assert.match(caps.version ?? '', /^\d+\.\d+\.\d+/)
    assert.ok(caps.models!.some((m) => m.id === 'opus' && m.label && m.efforts?.includes('high')), JSON.stringify(caps.models))
    assert.ok(caps.commands!.some((c) => c.name === 'compact' && !!c.description))
    assert.ok(caps.agents!.some((a) => a.name === 'general-purpose'))
  } finally {
    runnerEnv.query = saved.query; runnerEnv.resolveCli = saved.cli
    for (const [k, v] of Object.entries(saved.env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    forgetProbes()
    cleanup()
  }
})

