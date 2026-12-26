import { deprioritize } from '@boathouse/protocol/priority'
import { spawn, type ChildProcess } from 'node:child_process'
import { launchOfAsync } from '../claude-code/enginelaunch.js'
import { StringDecoder } from 'node:string_decoder'
import { randomUUID } from 'node:crypto'
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { afterTheFact } from '../claude-code/engines.js'
import type { Rec } from '../claude-code/store.js'
import { Chan } from '../codex-cli/chan.js'
import { machineLabel } from '../claude-code/machines.js'
import { remoteDirs, remoteEnv, startRemoteEngine } from '../claude-code/remoteengine.js'
import { buildArgs, type Access } from './args.js'
import { grokEnv, killGroup, NOT_INSTALLED, notInstalledOn, resolveGrok, SIGN_IN_HINT } from './cli.js'
import { remoteFacts } from './remote.js'
import { matchGrokModel } from './models.js'
import { MAX_LINE, newParseState, parseLine, type Msg } from './parse.js'
import { grokStatus, SIGNED_OUT_TEXT } from './status.js'

/** Test seam: where the CLI is looked up and how a turn's process starts. */
export const deps = { resolve: resolveGrok, spawn }

/** One turn's process, local or on another computer: all the turn reads and does with it. */
interface Run { pid: number | undefined; exited: Promise<number | null>; onData(f: (s: string) => void): void; onStderr(f: (s: string) => void): void; kill(): void }
/** The local child as a Run: its process group is killed here; the group of a process on another computer never is (that kill goes over the bridge). */
function localRun(child: ChildProcess): Run {
  return {
    pid: child.pid,
    exited: new Promise<number | null>((r) => {
      // The exit can come before the last bytes of stdout and stderr have been read (the result line, the reason for a failure): wait for the pipes to drain, but only briefly, since a helper that inherited them can hold them open.
      const drained = Promise.all([child.stdout, child.stderr].map((s) => new Promise<void>((d) => { if (!s || s.destroyed) return d(); s.once('close', () => d()); s.once('end', () => d()) })))
      child.once('exit', (c) => void Promise.race([drained, new Promise((d) => setTimeout(d, 300).unref())]).then(() => r(c))).once('error', () => r(null))
    }),
    onData: (f) => { const d = new StringDecoder('utf8'); child.stdout!.on('data', (b: Buffer) => f(d.write(b))) }, // a character split across two chunks stays whole
    onStderr: (f) => { const d = new StringDecoder('utf8'); child.stderr!.on('data', (b: Buffer) => f(d.write(b))) },
    kill: () => { if (child.pid) killGroup(child.pid) },
  }
}

const STDERR_KEEP = 8000
const AUTH = /not\s+(logged|signed)\s+in|log\s*in\s+required|unauthori[sz]ed|unauthenticated|authentication (failed|required)|invalid api key|please (log|sign)\s*in/i
/** What a headless grok says on stderr when it refused a call: `permission required: Write `/x/note.txt` was not run, as a headless run cannot ask for approval`. */
const REFUSED = /permission required:\s*(.+?)\s+was not run\b/i

const text = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x === 'object' && (x as { type?: string }).type === 'text' ? String((x as { text?: unknown }).text ?? '') : '')).join('') : '')

/** A failure in plain words; one that looks like a sign-in problem also says how to sign in. */
export function failure(msg: string): string {
  const m = msg.trim() || 'Grok failed'
  return AUTH.test(m) || SIGNED_OUT_TEXT.test(m) ? `${m.slice(0, 300)}. ${SIGN_IN_HINT}` : m
}

/** A stored failure the Mac app can show: one line, at most 160 characters (it hides anything longer, and any multi-line text, as "Something went wrong."). The CLI's whole text goes to stderr. */
export function oneLine(msg: string): string {
  const m = msg.replace(/\s+/g, ' ').trim()
  if (m.length <= 160) return m
  const first = /^.{20,150}?[.!?](?=\s|$)/.exec(m)?.[0]
  return first ?? `${m.slice(0, 157)}...`
}

/**
 * The same mapping as the Cursor engine (cursor-cli/query.ts `accessOf`); what reaches the engine is traced there. A delegated child copies its parent's `startMode`; an owner start of a "decides" engine has none.
 *  - skip / bypass -> `force` (`--always-approve`): runs everything.
 *  - ask / review / plan -> `ask` (`--deny Edit`): read-only.
 *  - none or act -> `default`: edits inside the session folder run (`--allow Edit(./**)`); everything else that needs approval is refused by the CLI.
 */
export function accessOf(rec: Rec, options: Options): Access {
  if ((options.permissionMode === 'bypassPermissions' && options.allowDangerouslySkipPermissions === true) || rec.bypassPermissions === true || rec.startMode === 'skip') return 'force'
  if (options.permissionMode === 'plan' || rec.startMode === 'ask' || rec.startMode === 'review') return 'ask'
  return 'default'
}

/**
 * The Grok engine as an SDK-shaped query: one `grok -p --output-format streaming-messages-json` process per user message, in the session's folder and its own process group; later turns pass `--resume <session id>`.
 * A headless grok has no approval hook either: `options.canUseTool` is never asked. In every mode the tripwire asks the approval policy about each tool call as it starts and kills the process group on a hit.
 * That detects; it cannot prevent. What the CLI itself will not run unasked (a shell command that is not read-only, an edit outside the folder) it refuses on its own.
 */
export function grokQuery(ctx: Ctx, rec: Rec, { prompt, options }: { prompt: AsyncIterable<SDKUserMessage>; options: Options }): Query {
  const out = new Chan<SDKMessage>()
  const cwd = options.cwd ?? rec.cwd
  let chatId: string | undefined = options.resume
  let announced: string | undefined // the session id the runner has seen in an init message
  let proc: Run | undefined
  const away = rec.remote ? rec.machineId : undefined // the computer this runs on, when it is not the server
  let awayHome: string | undefined
  let closed = false
  let interrupting = false
  let stopRequested = false // a Stop that landed before the process existed
  let tripped: string | undefined
  let turnAt = Date.now()
  let curModel = rec.model ?? 'grok'

  const msg = (m: Msg): void => out.push({ uuid: randomUUID(), session_id: chatId ?? '', ...m } as unknown as SDKMessage)
  const init = (force: boolean): void => {
    if (announced !== undefined && announced === (chatId ?? '')) return
    announced = chatId ?? ''
    msg({ type: 'system', subtype: 'init', model: curModel, cwd, tools: [], mcp_servers: [], apiKeySource: 'none', permissionMode: force ? 'bypassPermissions' : 'default' })
  }
  const result = (o: { error?: string; empty?: boolean; text?: string }): void => {
    msg({ type: 'result', subtype: o.error || o.empty ? 'error_during_execution' : 'success', is_error: false, ...(o.error ? { errors: [o.error] } : {}), result: o.text ?? '', num_turns: o.empty ? 0 : 1, total_cost_usd: 0, duration_ms: Date.now() - turnAt, modelUsage: {}, usage: {} })
  }
  const kill = (): void => proc?.kill()
  const fail = (e: unknown): void => { if (closed) return; closed = true; kill(); out.fail(Object.assign(e instanceof Error ? e : new Error(errMsg(e)), { fatal: true })) }

  /** One user message = one process. Resolves when it has exited and its result (or failure) is out. */
  async function turn(words: string): Promise<void> {
    turnAt = Date.now()
    interrupting = false
    stopRequested = false
    tripped = undefined
    const ln = away ? { env: {}, args: [] as string[], bin: undefined } : await launchOfAsync(ctx, rec)
    const bin = away ? 'grok' : ln.bin ?? deps.resolve() // on another computer the daemon looks the name up there
    if (!bin) { init(false); return result({ error: NOT_INSTALLED }) }
    const access = accessOf(rec, options)
    const force = access === 'force'
    let listed: Awaited<ReturnType<typeof grokStatus>>['models'] = []
    const env = options.env ?? process.env
    if (away) {
      // That computer's own CLI answers: its models (asked once, cached; a slow answer falls back to the short list).
      try {
        const f = await remoteFacts(ctx, away)
        if (!f.path) { init(false); return result({ error: notInstalledOn(machineLabel(ctx, away)) }) }
        listed = f.models
        awayHome ??= (await remoteDirs(ctx, away)).home
      } catch (e) { init(false); return result({ error: `Grok could not be started on ${machineLabel(ctx, away)}: ${errMsg(e)}` }) }
    } else {
      try { listed = (await grokStatus(ctx)).models } catch { /* the model list is a convenience */ }
    }
    const bot = ctx.agents.get(rec.agentId)
    const pick = matchGrokModel(listed, options.model ?? bot?.codingModel ?? bot?.model) // the start's own model, else the Bot's coding model, else its chat model (which falls through unless grok lists it)
    if (pick.model) curModel = pick.model
    if (pick.wanted && !pick.fromBot) options.stderr?.(`Grok does not offer ${pick.wanted}; using its own default\n`)
    if (closed) return
    if (stopRequested) { stopRequested = false; init(false); return result({ empty: true }) }
    const argv = buildArgs({ prompt: words, ...(pick.model ? { model: pick.model } : {}), ...(chatId ? { resumeId: chatId } : {}), access, cwd })
    if (ln.args.length) argv.splice(argv.length - 2, 0, ...ln.args) // before `-- <prompt>`
    let run: Run
    if (away) {
      try { run = await startRemoteEngine(ctx, rec, { command: bin, args: argv, cwd, env: remoteEnv(grokEnv, { home: awayHome! }), closeStdin: true, ...(options.stderr ? { onStderr: options.stderr } : {}) }) } catch (e) { return result({ error: `Grok could not be started on ${machineLabel(ctx, away)}: ${errMsg(e)}` }) }
      if (closed) return void run.kill()
      if (stopRequested) { stopRequested = false; run.kill(); init(false); return result({ empty: true }) }
    } else {
      let child: ChildProcess
      try { child = deps.spawn(bin, argv, { cwd, env: { ...grokEnv(env), ...ln.env }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { return result({ error: `Grok could not be started: ${errMsg(e)}` }) }
      child.on('error', (e) => options.stderr?.(`Grok: ${e.message}\n`)) // a spawn failure is an `error` event, not a throw: unhandled, it takes the whole server down
      if (!child.pid) return result({ error: `Grok could not be started. Check that ${bin} runs and that the folder ${cwd} exists.` })
      rec.pid = child.pid
      deprioritize(child.pid)
      run = localRun(child)
    }
    proc = run
    const exited = run.exited
    const st = newParseState()
    let buf = ''
    let tail = '' // stderr and non-JSON lines, capped
    let sawResult = false
    let held: Msg | undefined // a `cancelled` result waits for the exit: the CLI's reason (stderr) can arrive after it
    const note = (s: string): void => { tail = (tail + s).slice(-STDERR_KEEP); options.stderr?.(s) }
    const handleLine = (line: string): void => {
      if (closed || tripped || !line.trim()) return
      if (line.length > MAX_LINE) return overflow()
      if (!line.trimStart().startsWith('{')) return note(`${line}\n`)
      try { JSON.parse(line) } catch { return note(`${line}\n`) }
      const before = st.sessionId
      for (const m of parseLine(cwd, line, st)) {
        if (st.sessionId && st.sessionId !== before) chatId = st.sessionId
        if (m.type === 'system') { chatId = st.sessionId ?? chatId; init(force); continue }
        init(force)
        if (m.type === 'result') { sawResult = true; chatId = st.sessionId ?? chatId; if (((m.errors as string[] | undefined) ?? [])[0] === 'cancelled') held = m; else finish(m); continue }
        msg(m)
        if (m.type === 'assistant') for (const b of ((m.message as { content?: Record<string, any>[] }).content ?? [])) if (b.type === 'tool_use' && afterTheFactTrip(String(b.name), (b.input ?? {}) as Record<string, unknown>)) return
      }
    }
    /** Tripwire, every mode: the policy's own question about a call that is already starting. */
    const afterTheFactTrip = (name: string, input: Record<string, unknown>): boolean => {
      let why: string | undefined
      try { why = afterTheFact.needsHuman?.(ctx, rec, name, input) } catch { why = undefined }
      if (!why) return false
      const long = `Stopped: Grok started a call Tabs would have asked about (${why}). Tabs killed it as soon as it noticed, but the call may already have run. Check the folder and git status.`
      const short = `Grok stopped this turn: ${why}.` // one short line without the word "error": the Mac app hides any error over 160 characters
      tripped = short.length <= 160 && !/[\r\n]|error/i.test(short) ? short : 'Grok stopped this turn.'
      options.stderr?.(`${long}\n`)
      kill()
      return true
    }
    const overflow = (): void => { tripped = 'Grok printed a line longer than Tabs reads (8 MB), so Tabs stopped it.'; kill() }
    /** The owner-visible sentence for a call the CLI refused (it cannot ask): short, one line, no "error". The CLI's own line is on stderr. */
    const refused = (): string | undefined => {
      const what = REFUSED.exec(tail)?.[1]?.replace(/\s+/g, ' ').slice(0, 70)
      if (!what) return undefined
      const s = `Grok did not run ${what}: a headless run cannot ask for approval.`
      return s.length <= 160 && !/error/i.test(s) ? s : 'Grok did not run a call that needs approval: a headless run cannot ask.'
    }
    const finish = (m: Msg): void => {
      let errs = (m.errors as string[] | undefined) ?? []
      if (errs.length && !interrupting) { const r = errs[0] === 'cancelled' ? refused() : undefined; if (!r && errs[0]!.length > 160) options.stderr?.(`Grok: ${errs[0]!.slice(0, 2000)}\n`); errs = [r ?? oneLine(failure(errs[0]!))] }
      if (errs.length) m = { ...m, errors: errs }
      const u = m.usage as Record<string, number> | undefined
      if (u && Object.keys(u).length) ledger(u)
      msg(m)
    }
    function ledger(u: Record<string, number>): void {
      const t = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 }
      const r = rec.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
      rec.tokens = { input: r.input + t.input, output: r.output + t.output, cacheRead: r.cacheRead + t.cacheRead, cacheWrite: r.cacheWrite + t.cacheWrite }
      try { ctx.usage.record({ agentId: rec.agentId, source: 'grok', model: curModel, tokens: { ...t, serverTools: 0 }, billing: 'subscription', sessionId: rec.id }) } catch { /* the ledger never fails a turn */ }
    }
    run.onData((t) => {
      buf += t
      for (let i; (i = buf.indexOf('\n')) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 1); handleLine(line) }
      if (buf.length > MAX_LINE) { buf = ''; overflow() } // an unterminated line this long is not stream-json
    })
    run.onStderr(note)
    const code = await exited
    if (buf.trim()) handleLine(buf)
    kill() // a leftover shell or helper of this run must not outlive it
    proc = undefined
    if (closed) return
    if (tripped) { init(force); return result({ error: tripped }) }
    if (interrupting) { interrupting = false; if (sawResult && !held) return; return result({ empty: true }) } // the owner's own interrupt: the runner reads it as one
    if (held) return finish(held)
    if (sawResult) return
    init(force)
    const why = tail.split('\n').map((l) => l.trim()).find(Boolean) // the CLI's own words stay on stderr; the stored sentence is one short line and has no "error" (the app hides those)
    if (why) options.stderr?.(`Grok: ${why.slice(0, 2000)}\n`)
    const line = /usage limit|rate.?limit|hit your limit/i.test(tail) ? 'Grok usage limit reached.'
      : AUTH.test(tail) || SIGNED_OUT_TEXT.test(tail) ? `Not logged in. ${SIGN_IN_HINT}`
      : `Grok stopped with status ${code}${why ? '.' : ' and printed no result.'}`
    result({ error: oneLine(line) })
  }

  async function main(): Promise<void> {
    for await (const m of prompt) {
      if (closed) return
      await turn(text(m.message.content))
    }
    if (!closed) { closed = true; out.close() }
  }

  async function interrupt(): Promise<void> {
    if (!proc) { stopRequested = true; return }
    if (interrupting) return
    interrupting = true
    kill()
  }
  function close(): void {
    if (closed) return
    closed = true
    kill()
    out.close()
  }

  options.abortController?.signal.addEventListener('abort', close)
  void main().catch((e) => fail(e))
  return { next: () => out.next(), return: async () => (close(), { value: undefined, done: true as const }), throw: async (e: unknown) => (close(), Promise.reject(e)), [Symbol.asyncIterator]() { return this }, interrupt, close } as unknown as Query
}
