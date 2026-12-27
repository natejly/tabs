import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Platform, SlotId } from '@boathouse/protocol'
import { DEFAULT_APPROVAL_MODES } from '@boathouse/protocol'
import type { Sandbox } from './slots.js'
import type { BetaMessage, Block, ClaudeClient, ReviewRequest, StreamHandlers, TurnRequest } from './claude.js'
import { loadConfig } from './config.js'
import type { PluginManifest } from './plugins/types.js'
import { BUILTIN } from './plugins/builtin.js'
import { forEveryBot } from './plugins/registry.js'
import { createCtx, type Ctx } from './ctx.js'
import { TOKEN_TTL_MS } from './plugins/devices/index.js'
import { quiet } from './plugins/notify/quiet.js'

/** The six coding plugins the suite's Bots get on top of SUITE_DEFAULTS. */
export const CODING_FAMILY = ['claude-code', 'codex-cli', 'grok-cli', 'cursor-cli', 'acp-engine', 'code-mcp']

// readPower() shells out to `pmset`; a PATH stub that reports mains keeps tests from depending on the host's battery (policy() pauses indexing under 20%).
const pmsetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'boathouse-pmset-'))
fs.writeFileSync(path.join(pmsetDir, 'pmset'), "#!/bin/sh\necho \"Now drawing from 'AC Power'\"\n", { mode: 0o755 })
process.env.PATH = `${pmsetDir}${path.delimiter}${process.env.PATH ?? ''}`
process.on('exit', () => fs.rmSync(pmsetDir, { recursive: true, force: true }))

/** Scripted Claude: stream() pops the next scripted message; review() uses `reviewer`. */
export class FakeClaude implements ClaudeClient {
  calls: TurnRequest[] = []
  reviews: ReviewRequest[] = []
  constructor(
    public script: Array<Block[] | ((req: TurnRequest) => Block[])>,
    public reviewer: (r: ReviewRequest) => unknown = () => ({ verdict: 'allow', reason: 'looks fine' }),
  ) {}

  async stream(req: TurnRequest, h: StreamHandlers): Promise<BetaMessage> {
    const next = this.script[this.calls.length]
    this.calls.push(req)
    if (!next) throw new Error('FakeClaude: script exhausted')
    const content = typeof next === 'function' ? next(req) : next
    for (const b of content) {
      if (b.type === 'text') (h.start('text'), h.delta('text', b.text))
      else if (b.type === 'tool_use' && req.streamTools?.includes(b.name)) { const j = JSON.stringify(b.input); for (let i = 0; i < j.length; i += 4) h.toolInput?.(b.id, b.name, j.slice(i, i + 4)) }
      else if (b.type === 'thinking') (h.start('thinking'), b.thinking && h.delta('thinking', b.thinking))
      else if ((b.type as string) === 'redacted_thinking') h.start('thinking')
    }
    const stop_reason = content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'
    return { id: 'msg_fake', type: 'message', role: 'assistant', model: req.model, content, stop_reason } as unknown as BetaMessage
  }
  async review(r: ReviewRequest): Promise<unknown> {
    this.reviews.push(r)
    return this.reviewer(r)
  }
}

/** Parks the model's first call until `release()`, so a test can send more messages while a turn is running. */
export function holdFirstCall(claude: FakeClaude): { release(): void; started(): boolean } {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  let started = false
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => {
    if (!started) { started = true; await gate }
    return orig(req, h)
  }
  return { release, started: () => started }
}

export const text = (t: string): Block => ({ type: 'text', text: t, citations: null }) as unknown as Block
export const toolUse = (id: string, name: string, input: Record<string, unknown>): Block =>
  ({ type: 'tool_use', id, name, input }) as unknown as Block

export const thinking = (t: string, signature = 'sig'): Block => ({ type: 'thinking', thinking: t, signature }) as unknown as Block
export const redacted = (): Block => ({ type: 'redacted_thinking', data: 'enc' }) as unknown as Block

/** Box that records commands and answers without Docker. */
export class FakeBox implements Sandbox {
  commands: string[] = []
  state = async () => 'running' as const
  label = () => 'fake-box'
  async exec(_a: string, command: string) {
    if (!command.includes('-newermt')) this.commands.push(command) // the end-of-turn new-files scan is bookkeeping, not something a test scripted
    return { output: `ran: ${command}\n`, exitCode: 0 }
  }
  /** Argv arrays handed to execArgv (never joined into a string). */
  argvCommands: string[][] = []
  async execArgv(_a: string, argv: string[]) {
    this.argvCommands.push(argv)
    return { output: '', exitCode: 0 }
  }
  readFile = async () => ''
  writeFile = async () => {}
  list = async () => ''
  copyOut: NonNullable<Sandbox['copyOut']> = async () => Buffer.alloc(0)
  reset = async () => {}
  stop = async () => {}
}

// A test that never calls cleanup() (or throws first) used to leave its root in $TMPDIR for good (tens of thousands of them by 2026-11-07); one exit hook sweeps what is left.
const roots = new Set<string>()
process.once('exit', () => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }) })

/**
 * What a new Bot got before every plugin became a default (and before each Bot had its own computer). The suite's fixtures, prompts and tool counts
 * were written against this set, so its Bots keep it; a test of the product defaults sets `ctx.plugins.extraDefaults = []` and `ctx.plugins.defaultRule = undefined`.
 */
const NOT_IN_SUITE = ['claude-code', 'codex-cli', 'grok-cli', 'cursor-cli', 'acp-engine', 'code-mcp', 'botcomputer']
const SUITE_DEFAULTS = (m: PluginManifest): boolean => !NOT_IN_SUITE.includes(m.id) && (!!m.defaultEnabled || (forEveryBot(m) && !m.everyBot))

quiet.enabled = false // phone pushes in tests must not depend on the time of day
export function makeCtx(claude: ClaudeClient, box: Sandbox = new FakeBox(), plugins?: PluginManifest[], slotDefaults?: Partial<Record<SlotId, string>>): { ctx: Ctx; root: string; cleanup(): void; /** Inbox wakes the Bot would have received (no turn runs). */ wakes: { botId: string; text: string }[] } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'boathouse-test-'))
  roots.add(root)
  const fakebox: PluginManifest = {
    id: 'fakebox', name: 'Fake box', icon: 'terminal', version: '1.0.0', description: 'Test sandbox', tools: [], hot: [], outbound: [],
    hidden: true, suggestable: false, defaultEnabled: false,
    provides: [{ slot: 'sandbox', id: 'fake', label: 'Fake', impl: box }],
  }
  const ctx = createCtx({ claude, cfg: loadConfig({}, root), plugins: [fakebox, ...(plugins ?? []).filter((p) => !BUILTIN.includes(p))], defaultRule: SUITE_DEFAULTS, extraDefaults: ['computer', ...CODING_FAMILY] /* the suite's Bots keep Bot computers and the six coding plugins on top of SUITE_DEFAULTS */, slotDefaults: { sandbox: 'fake', retrieval: 'keyword', ...slotDefaults } })
  ctx.agents.update(ctx.agents.ensureMain().id, { autoMode: false }) // Auto is the product default; its tests opt in (no OpenAI key here, so Auto would park an unresolved card)
  ctx.settings.put({ pauseWhenLocked: false, pauseWhenLowPower: false /* this host's lock screen or Low Power Mode must not decide a test (P01) */, autonomyOverride: true, approvalModes: DEFAULT_APPROVAL_MODES, assistant: { decide: false }, allowUnsignedPlugins: true, loop: { toolSearch: 'off', ctxtree: false } /* the default model is claude-cli now: auto would defer tools behind tool_search, and the unset tree would tag every message with <m id/>; the suite's scripted calls expect neither (their tests opt in) */ }, 'owner') // production defaults are on; tests opt in
  const wakes: { botId: string; text: string }[] = []
  ctx.inbox.sendWake = async (botId, text) => void wakes.push({ botId, text })
  return { ctx, root, wakes, cleanup: () => (ctx.tasks.stop(), ctx.plugins.stop(), ctx.scheduler.stop(), ctx.db.close(), fs.rmSync(root, { recursive: true, force: true }), roots.delete(root)) }
}

/** Gives `model` a list price so the ledger can count dollars for it. Real calls are plan- or local-billed ($0), so a test of the metering itself has to meter on purpose. */
export function priceModel(ctx: Ctx, model: string, priceIn: number, priceOut: number): void {
  ctx.settings.put({ modelOverrides: { ...ctx.settings.get().modelOverrides, [model]: { priceIn, priceOut } } }, 'owner')
}

/** `ms` is a ceiling, not a delay: a passing wait returns the moment `cond` holds. 20 s so a fake CLI that starts late under heavy machine load (many parallel test jobs) does not flake. */
export async function waitFor(cond: () => boolean, ms = 20000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('waitFor timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}

/** Processes of this machine, read from /proc (Linux). */
interface Proc { pid: number; state: string; parent: number; session: number }
export const procs = (): Proc[] => fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d)).flatMap((d) => {
  try {
    const f = fs.readFileSync(`/proc/${d}/stat`, 'utf8').replace(/^[^]*\) /, '').split(' ')
    return [{ pid: Number(d), state: f[0]!, parent: Number(f[1]), session: Number(f[3]) }]
  } catch { return [] }
})
export const alive = (pids: number[]) => procs().filter((p) => pids.includes(p.pid) && p.state !== 'Z').map((p) => p.pid)
/** Everything a job started: its session, and children that opened a session of their own. */
export const family = (pid: number): number[] => {
  const all = procs(), ours = new Set([pid])
  for (let n = 0; n !== ours.size; ) { n = ours.size; for (const p of all) if (p.session === pid || ours.has(p.parent)) ours.add(p.pid) }
  return [...ours]
}
export const reap = (pids: number[]) => { for (const p of alive(pids)) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }

/** Puts an online macOS daemon on the bridge, so `mac`'s local-exec slot is available (no frames are answered). */
export function addMac(ctx: Ctx, id = 'm1'): void {
  ctx.bridge.hello(id, { label: 'Mac', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' })
}

/** A paired-device row and its token, for tests (the app itself only mints one through pairing). */
export function mintTestDevice(ctx: Ctx, id: string, label: string, platform: Platform): { deviceId: string; deviceToken: string } {
  const deviceToken = crypto.randomBytes(32).toString('hex')
  const now = Date.now()
  ctx.store<{ id: string }>('devices').put({ id, label, platform, tokenHash: crypto.createHash('sha256').update(deviceToken).digest('hex'), createdAt: now, lastSeenAt: now, expiresAt: now + TOKEN_TTL_MS } as never)
  return { deviceId: id, deviceToken }
}
