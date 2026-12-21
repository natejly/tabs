// A scripted stand-in for `@cursor/sdk` (test helper, not the real SDK): the parts worker.mjs uses (Agent.create/resume, run.stream/wait/cancel, Cursor.auth, Cursor.models).
// No network, no Cursor account, no ~/.cursor: sign-in state and the agent store live under $HOME (the test seam points it at a temp dir).
// FAKE_CURSOR_AUTH = in (default) | none; a marker file in $HOME (written by a fake login or logout) wins. FAKE_CURSOR_LOG = a file that gets one JSON line per create/resume/send/cancel.
// A message's text is the script (the first line carrying the keyword; the runner puts a hint before it): `SHELL: <cmd>` runs it for real after a short delay (like a tool that already started),
// `PATCH: <file>=<text>` writes a file, `WRITEOUT: <abs path>=<text>` writes outside the folder, `MALFORMED:` streams junk first, `FAIL now` fails the run, `THINK: <t>` streams a reasoning message first, `TASK: <what>` runs a read-only `task` sub-agent (a hook-gated tool call), `SLOW:` keeps the run open until it is steered or cancelled (or FAKE_CURSOR_SLOW_MS), anything else is echoed.
// Run.steer answers `complete_delivered` (the words join the run's reply) or, with FAKE_CURSOR_STEER=revert, `revert_to_followup`. `send` takes a string or {text, images}; images are only counted in the log. createAgentPlatform keeps one record per finished run in $FAKE_CURSOR_STATE/fake-runs.json, so a rewind moves a head file and logs it.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const version = '0.0.0-fake'
if (process.env.FAKE_CURSOR_WARN) { process.emitWarning('SQLite is an experimental feature and might change at any time', 'ExperimentalWarning'); await new Promise((r) => setTimeout(r, 50)) } // what the real SDK's node:sqlite import prints on stderr
const home = process.env.HOME ?? '/nonexistent'
const profile = home.includes('engine-profiles') // an engine account's own home (status and login workers): its own sign-in, signed out until it logs in
const state = (profile ? home : process.env.FAKE_CURSOR_STATE) ?? home // sign-in marker and agent store (the session's own HOME is private, so a test points this elsewhere)
const marker = path.join(state, 'fake-cursor-auth')
const store = path.join(state, 'fake-agents.json')
const log = (o) => { if (process.env.FAKE_CURSOR_LOG) fs.appendFileSync(process.env.FAKE_CURSOR_LOG, JSON.stringify(o) + '\n') }
const authNow = () => (fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : (profile ? 'none' : (process.env.FAKE_CURSOR_AUTH ?? 'in')))
const runsFile = path.join(state, 'fake-runs.json')
const headFile = path.join(state, 'fake-head')
const runsOf = () => { try { return JSON.parse(fs.readFileSync(runsFile, 'utf8')) } catch { return [] } }
const agents = () => { try { return JSON.parse(fs.readFileSync(store, 'utf8')) } catch { return [] } }
const named = (name, message, extra = {}) => Object.assign(new Error(message), { name, ...extra })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Cursor's hook runner, as far as the engine relies on it: hooks come from $HOME/.cursor/hooks.json when the "user" setting source is on; each matching command gets the request on stdin; exit 2, a deny, or (failClosed) any failure blocks the tool. FAKE_CURSOR_ORDER=event-first announces a tool before its hooks run. FAKE_CURSOR_NOHOOKS=1 runs tools ungated (a build whose hooks did not load). */
async function runHooks(options, events, payload) {
  const sources = options?.local?.settingSources ?? []
  if (process.env.FAKE_CURSOR_NOHOOKS || !sources.includes('user')) return { ok: true }
  let cfg
  try { cfg = JSON.parse(fs.readFileSync(path.join(home, '.cursor', 'hooks.json'), 'utf8')) } catch { return { ok: true } }
  for (const event of events) {
    for (const h of cfg.hooks?.[event] ?? []) {
      const r = await new Promise((resolve) => {
        // As the real SDK does: `$SHELL -lc '<command> <<CURSOR_HOOK_EOF ...'`, with the worker's env (so a login shell's startup files run first).
        const c = spawn(process.env.SHELL || '/bin/sh', ['-lc', `${h.command} <<'CURSOR_HOOK_EOF'\n${JSON.stringify({ ...payload, hook_event_name: event })}\nCURSOR_HOOK_EOF`], { env: process.env, stdio: ['ignore', 'pipe', 'ignore'] })
        let out = ''
        c.stdout.on('data', (b) => (out += b))
        c.on('error', () => resolve({ code: 1, out: '' }))
        c.on('close', (code) => resolve({ code, out }))
      })
      let j = {}
      try { j = JSON.parse(r.out) } catch { /* no JSON */ }
      const denied = r.code === 2 || j.permission === 'deny' || (h.failClosed === true && r.code !== 0)
      log({ hook: event, permission: denied ? 'deny' : 'allow' })
      if (denied) return { ok: false, message: j.user_message ?? 'blocked by hook' }
    }
  }
  return { ok: true }
}

export const Cursor = {
  auth: {
    status: async () => (authNow() === 'none' ? { status: 'logged-out' } : { status: 'logged-in', backendUrl: 'https://api.example.test', email: 'fake@example.test' }),
    login: async ({ onLoginUrl }) => { onLoginUrl?.(process.env.FAKE_CURSOR_LOGIN_URL ?? 'https://cursor.com/loginDeepControl?uuid=fake'); await sleep(Number(process.env.FAKE_CURSOR_LOGIN_MS ?? 300)); fs.writeFileSync(marker, 'in'); return { apiKey: 'fake-not-a-key', apiKeyExpiresAtMs: 0 } },
    logout: async () => { fs.writeFileSync(marker, 'none') },
  },
  models: { list: async () => [{ id: 'fake-model', displayName: 'Fake Model', aliases: ['fm'] }, { id: 'composer-2', displayName: 'Composer 2' }] },
}

/** The slice of the SDK's run store the worker's rewind uses. */
export async function createAgentPlatform() {
  const runs = runsOf()
  return {
    store: { listRuns: async (agentId) => ({ items: runs.filter((r) => r.agentId === agentId).map((r) => ({ runId: r.runId, agentId, turnNumber: r.turnNumber, startCheckpointRef: { blobId: Buffer.from(`cp-${r.turnNumber}`).toString('hex') } })) }) },
    checkpointStore: {
      getBlobStore: async () => ({ getBlob: async (_, id) => new Uint8Array(id) }),
      saveCheckpoint: async (agentId, cp) => { const b = Buffer.from(cp.toBinary()).toString(); fs.writeFileSync(headFile, b); log({ rewound: b }); return { blobId: b } },
    },
  }
}

export class Agent {
  static async create(options) {
    log({ create: options })
    const id = `agent-${Math.random().toString(36).slice(2, 10)}`
    fs.writeFileSync(store, JSON.stringify([...agents(), id]))
    return new Agent(id, options)
  }
  static async resume(id, options) {
    log({ resume: id, options })
    if (!agents().includes(id)) throw named('AgentNotFoundError', `Agent ${id} not found`)
    return new Agent(id, options)
  }
  constructor(id, options) { this.agentId = id; this.options = options; this.run = undefined }
  close() { this.run?.cancel() }
  async send(message) {
    if (this.run && this.run.status === 'running') throw named('AgentBusyError', 'agent already has an active run')
    const text = typeof message === 'string' ? message : message.text
    log({ send: text.slice(0, 300), ...(typeof message === 'object' && message.images?.length ? { images: message.images.map((i) => ({ mimeType: i.mimeType, bytes: i.data.length })) } : {}) })
    return (this.run = new Run(this.agentId, this.options.local?.cwd ?? process.cwd(), text, this.options))
  }
}

class Run {
  constructor(agentId, cwd, text, options) { this.options = options; this.agentId = agentId; this.cwd = cwd; this.text = text; this.id = `run-${Math.random().toString(36).slice(2, 8)}`; this.status = 'running'; this.cancelled = false; this.child = undefined; this.out = ''; this.final = undefined; this.steered = []; this.turn = runsOf().filter((r) => r.agentId === agentId).length + 1 }
  async steer(t) { if (this.status !== 'running' || process.env.FAKE_CURSOR_STEER === 'revert') return 'revert_to_followup'; this.steered.push(t); log({ steer: t.slice(0, 200) }); return 'complete_delivered' }
  async cancel() { this.cancelled = true; log({ cancel: true }); if (this.child) try { process.kill(-this.child.pid, 'SIGKILL') } catch { /* gone */ } }
  async wait() { while (!this.final) await sleep(20); return this.final }
  async *stream() {
    const base = { agent_id: this.agentId, run_id: this.id }
    const text = this.text
    const say = (t) => ({ ...base, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: t }] } })
    const done = (status, extra = {}) => { fs.writeFileSync(runsFile, JSON.stringify([...runsOf(), { runId: this.id, agentId: this.agentId, turnNumber: this.turn }])); this.status = status; this.final = { id: this.id, status, usage: { inputTokens: 20, outputTokens: 10, cacheReadTokens: 5, cacheWriteTokens: 0, totalTokens: 30 }, ...extra } }
    if (/MALFORMED:/.test(text)) {
      process.stdout.write('this is not json\n'); process.stdout.write('[1,2,3]\n'); process.stdout.write('{"ev":"nonsense"}\n')
      yield null; yield 42; yield { type: 'tool_call' }; yield { type: 'assistant', message: null }; yield { type: 'tool_call', call_id: 'weird', name: 'read', status: 'completed', args: 'a string', result: 7 }; yield { type: 'mystery', x: 1 }
      yield say('survived the junk'); return done('finished', { result: 'survived the junk' })
    }
    if (/FAIL now/.test(text)) return done('error', { error: { message: 'refused the sign-in', code: 'unauthenticated' } })
    const th = /THINK:[ \t]*(.+)/.exec(text)
    if (th) yield { ...base, type: 'thinking', text: th[1].trim() }
    const tk = /TASK:[ \t]*(.+)/.exec(text)
    if (tk) {
      const id = `t-${this.id}`
      const args = { description: tk[1].trim(), prompt: `Look into: ${tk[1].trim()}`, subagentType: 'explore' }
      yield { ...base, type: 'tool_call', call_id: id, name: 'task', status: 'running', args }
      const h = await runHooks(this.options, ['preToolUse'], { tool_use_id: id, tool_name: 'Task', tool_input: args })
      if (!h.ok) { yield { ...base, type: 'tool_call', call_id: id, name: 'task', status: 'error', args, result: { status: 'error', error: h.message } }; yield say(`Blocked: ${h.message}`); return done('finished', { result: 'blocked' }) }
      yield { ...base, type: 'task', status: 'running', text: `exploring ${args.description}` }
      yield { ...base, type: 'tool_call', call_id: id, name: 'task', status: 'completed', args, result: { status: 'success', value: { conversationSteps: [{ assistantMessage: { text: `Found nothing to change for ${args.description}.` } }] } } }
      yield say('The helper finished.'); return done('finished', { result: 'The helper finished.' })
    }
    if (/SLOW:/.test(text)) {
      const until = Date.now() + Number(process.env.FAKE_CURSOR_SLOW_MS ?? 4000)
      yield say('working')
      while (!this.cancelled && !this.steered.length && Date.now() < until) await sleep(25)
      if (this.cancelled) return done('cancelled')
      const t = `Worked${this.steered.length ? ` with: ${this.steered.join(' | ')}` : ''}.`
      yield say(t); return done('finished', { result: t })
    }
    const sh = /SHELL:[ \t]*(.+)/.exec(text)
    const pa = /PATCH:[ \t]*([^=\s]+)=(.*)/.exec(text)
    const wo = /WRITEOUT:[ \t]*([^=\s]+)=(.*)/.exec(text)
    const blocked = async (id, name, args, toolInput) => {
      const events = name === 'shell' ? ['preToolUse', 'beforeShellExecution'] : ['preToolUse']
      const h = await runHooks(this.options, events, { tool_use_id: id, tool_name: name === 'shell' ? 'Shell' : 'Write', tool_input: toolInput, ...(name === 'shell' ? { command: toolInput.command, cwd: this.cwd } : {}) })
      if (h.ok) return undefined
      return [{ ...base, type: 'tool_call', call_id: id, name, status: 'error', args, result: { status: 'error', error: h.message } }, say(`Blocked: ${h.message}`)]
    }
    if (sh) {
      const command = sh[1].trim()
      const id = `c-${this.id}`
      const early = process.env.FAKE_CURSOR_ORDER === 'event-first' // the SDK may announce a tool before it runs the hooks
      if (early) yield { ...base, type: 'tool_call', call_id: id, name: 'shell', status: 'running', args: { command } }
      const stop = await blocked(id, 'shell', { command }, { command })
      if (stop) { for (const e of stop) yield e; return done('finished', { result: 'blocked' }) }
      if (this.cancelled) return done('cancelled')
      // The real SDK reports a tool once it is under way: start the command, then say so.
      const child = spawn('/bin/sh', ['-c', command], { cwd: this.cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
      this.child = child
      log({ ran: command, pid: child.pid })
      let out = ''
      child.stdout.on('data', (b) => (out += b)); child.stderr.on('data', (b) => (out += b))
      const exited = new Promise((res) => child.once('exit', (c) => res(c)))
      if (!early) yield { ...base, type: 'tool_call', call_id: id, name: 'shell', status: 'running', args: { command } }
      const code = await exited
      if (this.cancelled) return done('cancelled')
      yield { ...base, type: 'tool_call', call_id: id, name: 'shell', status: code === 0 ? 'completed' : 'error', args: { command }, result: { status: code === 0 ? 'success' : 'error', value: { exitCode: code ?? 1, stdout: out, stderr: '' } } }
      yield say(`Ran it (exit ${code}).`); return done('finished', { result: `Ran it (exit ${code}).` })
    }
    if (pa || wo) {
      const [, file, content] = pa ?? wo
      const target = pa ? path.resolve(this.cwd, file) : file
      const id = `w-${this.id}`
      if (process.env.FAKE_CURSOR_ORDER === 'event-first') yield { ...base, type: 'tool_call', call_id: id, name: 'write', status: 'running', args: { path: file, fileText: content } }
      const stop = await blocked(id, 'write', { path: file, fileText: content }, { path: file, fileText: content })
      if (stop) { for (const e of stop) yield e; return done('finished', { result: 'blocked' }) }
      if (this.cancelled) return done('cancelled')
      fs.writeFileSync(target, content); log({ wrote: target })
      if (process.env.FAKE_CURSOR_ORDER !== 'event-first') yield { ...base, type: 'tool_call', call_id: id, name: 'write', status: 'running', args: { path: file, fileText: content } }
      yield { ...base, type: 'tool_call', call_id: id, name: 'write', status: 'completed', args: { path: file, fileText: content }, result: { status: 'success', value: { path: file } } }
      yield say(`Wrote ${file}.`); return done('finished', { result: `Wrote ${file}.` })
    }
    const last = text.trim().split('\n').pop() ?? ''
    yield say(`Hello from fake Cursor: ${last.slice(0, 80)}`)
    done('finished', { result: `Hello from fake Cursor: ${last.slice(0, 80)}` })
  }
}
