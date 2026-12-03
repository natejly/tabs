import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { afterTheFact } from '../claude-code/engines.js'
import type { Rec } from '../claude-code/store.js'
import { Chan } from '../codex-cli/chan.js'
import { buildArgs, cannotRunReadOnly, type Access } from './args.js'
import { cursorEnv, helpFlags, killGroup, NOT_INSTALLED, resolveCursor, SIGN_IN_HINT } from './cli.js'
import { matchCursorModel } from './models.js'
import { MAX_LINE, newParseState, parseLine, type Msg } from './parse.js'
import { cursorStatus, SIGNED_OUT_TEXT } from './status.js'

/** Test seam: where the CLI is looked up and how a turn's process starts. */
export const deps = { resolve: resolveCursor, spawn }

const STDERR_KEEP = 8000
const AUTH = /not\s+(logged|signed)\s+in|log\s*in\s+required|unauthori[sz]ed|unauthenticated|authentication (failed|required)|invalid api key|please (log|sign)\s*in/i

const text = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x === 'object' && (x as { type?: string }).type === 'text' ? String((x as { text?: unknown }).text ?? '') : '')).join('') : '')

/** A failure in plain words; one that looks like a sign-in problem also says how to sign in. */
export function failure(msg: string): string {
  const m = msg.trim() || 'Cursor failed'
  return AUTH.test(m) || SIGNED_OUT_TEXT.test(m) ? `${m.slice(0, 300)}. ${SIGN_IN_HINT}` : m
}

/**
 * What reaches the engine (traced): the runner always passes `permissionMode: 'default'` (runner.ts:1236) and `bypassPermissions` only when `rec.bypassPermissions` survived `bypassProblem`, which refuses non-Claude engines
 * (runner.ts:1220, bypass.ts:19, so that branch is unreachable today). An owner-started session gets no `startMode` from `startModeFor` for a "decides" engine (ownerstart.ts:114, protocol codeMode.ts:15). A delegated child
 * copies its parent's `startMode` (delegate.ts:131), so an explicit ask / review / skip can still arrive on `rec.startMode`. The Bot's own autonomy level is not read: it governs cards this engine cannot show.
 *  - skip / bypass -> `force` (`--force`): runs everything.
 *  - ask / review / plan -> `ask` (`--mode ask`): read-only.
 *  - none or act -> `default`: Cursor's own print-mode default; edits apply, shell is rejected unless the owner's Cursor allowlist permits it.
 */
export function accessOf(rec: Rec, options: Options): Access {
  if ((options.permissionMode === 'bypassPermissions' && options.allowDangerouslySkipPermissions === true) || rec.bypassPermissions === true || rec.startMode === 'skip') return 'force'
  if (options.permissionMode === 'plan' || rec.startMode === 'ask' || rec.startMode === 'review') return 'ask'
  return 'default'
}

/**
 * The Cursor engine as an SDK-shaped query: one `cursor-agent -p` process per user message, in the session's folder and its own process group; later turns pass `--resume <chat id>`.
 * There is no approval hook in print mode, so `options.canUseTool` is never asked and edits are NOT pre-approved. In every mode the tripwire asks the approval policy about each tool call as it starts
 * and kills the process group on a hit. That detects; it cannot prevent.
 */
export function cursorQuery(ctx: Ctx, rec: Rec, { prompt, options }: { prompt: AsyncIterable<SDKUserMessage>; options: Options }): Query {
  const out = new Chan<SDKMessage>()
  const cwd = options.cwd ?? rec.cwd
  let chatId: string | undefined = options.resume
  let announced: string | undefined // the chat id the runner has seen in an init message
  let proc: ChildProcess | undefined
  let closed = false
  let interrupting = false
  let tripped: string | undefined
  let turnAt = Date.now()
  let curModel = rec.model ?? 'auto'

  const msg = (m: Msg): void => out.push({ uuid: randomUUID(), session_id: chatId ?? '', ...m } as unknown as SDKMessage)
  const init = (force: boolean): void => {
    if (announced !== undefined && announced === (chatId ?? '')) return
    announced = chatId ?? ''
    msg({ type: 'system', subtype: 'init', model: curModel, cwd, tools: [], mcp_servers: [], apiKeySource: 'none', permissionMode: force ? 'bypassPermissions' : 'default' })
  }
  const result = (o: { error?: string; empty?: boolean; text?: string }): void => {
    msg({ type: 'result', subtype: o.error || o.empty ? 'error_during_execution' : 'success', is_error: false, ...(o.error ? { errors: [o.error] } : {}), result: o.text ?? '', num_turns: o.empty ? 0 : 1, total_cost_usd: 0, duration_ms: Date.now() - turnAt, modelUsage: {}, usage: {} })
  }
  const kill = (): void => { const p = proc?.pid; if (p) killGroup(p) }
  const fail = (e: unknown): void => { if (closed) return; closed = true; kill(); out.fail(Object.assign(e instanceof Error ? e : new Error(errMsg(e)), { fatal: true })) }

  /** One user message = one process. Resolves when it has exited and its result (or failure) is out. */
  async function turn(words: string): Promise<void> {
    turnAt = Date.now()
    interrupting = false
    tripped = undefined
    const bin = deps.resolve()
    if (!bin) { init(false); return result({ error: NOT_INSTALLED }) }
    const access = accessOf(rec, options)
    const force = access === 'force'
    let listed: Awaited<ReturnType<typeof cursorStatus>>['models'] = []
    try { listed = (await cursorStatus(ctx)).models } catch { /* the model list is a convenience */ }
    const pick = matchCursorModel(listed, options.model ?? ctx.agents.get(rec.agentId)?.model)
    if (pick.model) curModel = pick.model
    if (pick.wanted && !pick.fromBot) options.stderr?.(`Cursor does not offer ${pick.wanted}; using its own default\n`)
    const env = options.env ?? process.env
    const help = await helpFlags(bin, env)
    if (force && help && !help.force && !help.yolo) options.stderr?.('This Cursor version lists neither --force nor --yolo, so it runs without Skip permissions\n')
    if (cannotRunReadOnly(help, access)) { init(false); return result({ error: 'This session is read-only, but this Cursor version has no read-only mode (--mode ask), so Cursor would write files. Update Cursor (`cursor-agent update`).' }) }
    if (closed) return
    const argv = buildArgs({ prompt: words, ...(pick.model ? { model: pick.model } : {}), ...(chatId ? { resumeId: chatId } : {}), access, ...(help ? { help } : {}), cwd })
    let child: ChildProcess
    try { child = deps.spawn(bin, argv, { cwd, env: cursorEnv(env), detached: true, stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { return result({ error: `Cursor could not be started: ${errMsg(e)}` }) }
    proc = child
    child.on('error', (e) => options.stderr?.(`Cursor: ${e.message}\n`)) // a spawn failure is an `error` event, not a throw: unhandled, it takes the whole server down
    if (!child.pid) return result({ error: `Cursor could not be started. Check that ${bin} runs and that the folder ${cwd} exists.` })
    rec.pid = child.pid
    const exited = new Promise<number | null>((r) => child.once('exit', (c) => r(c)).once('error', () => r(null)))
    const st = newParseState()
    let buf = ''
    let tail = '' // stderr and non-JSON lines, capped
    let sawResult = false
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
        if (m.type === 'result') { sawResult = true; chatId = st.sessionId ?? chatId; finish(m); continue }
        msg(m)
        if (m.type === 'assistant') for (const b of ((m.message as { content?: Record<string, any>[] }).content ?? [])) if (b.type === 'tool_use' && afterTheFactTrip(String(b.name), (b.input ?? {}) as Record<string, unknown>)) return
      }
    }
    /** Tripwire, every mode: the policy's own question about a call that is already starting. */
    const afterTheFactTrip = (name: string, input: Record<string, unknown>): boolean => {
      let why: string | undefined
      try { why = afterTheFact.needsHuman?.(ctx, rec, name, input) } catch { why = undefined }
      if (!why) return false
      tripped = `Stopped: Cursor started a call Tabs would have asked about (${why}). Tabs killed it as soon as it noticed, but the call may already have run. Check the folder and git status.`
      options.stderr?.(`${tripped}\n`)
      kill()
      return true
    }
    const overflow = (): void => { tripped = 'Cursor printed a line longer than Tabs reads (8 MB), so Tabs stopped it.'; kill() }
    const finish = (m: Msg): void => {
      const errs = (m.errors as string[] | undefined) ?? []
      if (errs.length) m = { ...m, errors: [failure(errs[0]!)] }
      const u = m.usage as Record<string, number> | undefined
      if (u && Object.keys(u).length) ledger(u)
      msg(m)
    }
    function ledger(u: Record<string, number>): void {
      const t = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 }
      const r = rec.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
      rec.tokens = { input: r.input + t.input, output: r.output + t.output, cacheRead: r.cacheRead + t.cacheRead, cacheWrite: r.cacheWrite + t.cacheWrite }
      try { ctx.usage.record({ agentId: rec.agentId, source: 'cursor', model: curModel, tokens: { ...t, serverTools: 0 }, billing: 'subscription', sessionId: rec.id }) } catch { /* the ledger never fails a turn */ }
    }
    child.stdout!.on('data', (b: Buffer) => {
      buf += b.toString()
      for (let i; (i = buf.indexOf('\n')) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 1); handleLine(line) }
      if (buf.length > MAX_LINE) { buf = ''; overflow() } // an unterminated line this long is not stream-json
    })
    child.stderr!.on('data', (b: Buffer) => note(b.toString()))
    const code = await exited
    if (buf.trim()) handleLine(buf)
    kill() // a leftover shell or helper of this run must not outlive it
    proc = undefined
    if (closed) return
    if (tripped) { init(force); return result({ error: tripped }) }
    if (interrupting) { interrupting = false; return result({ empty: true }) } // the owner's own interrupt: the runner reads it as one
    if (sawResult) return
    init(force)
    const why = tail.trim()
    result({ error: failure(why ? `Cursor stopped with status ${code}: ${why.slice(0, 600)}` : `Cursor stopped with status ${code} and printed no result.`) })
  }

  async function main(): Promise<void> {
    for await (const m of prompt) {
      if (closed) return
      await turn(text(m.message.content))
    }
    if (!closed) { closed = true; out.close() }
  }

  async function interrupt(): Promise<void> {
    if (!proc?.pid || interrupting) return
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
