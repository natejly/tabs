import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { NeedsUnattendedModel } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { forceOrReset } from '../../gateapi.js'
import { errMsg } from '../../util.js'
import type { Rec } from '../claude-code/store.js'
import { Chan } from '../opencode/query.js'
import { NOT_INSTALLED, parseLine, resolveSdk, SIGNED_OUT, startWorker, type Worker } from './cli.js'

export const ATTENDED_ONLY = 'Cursor runs on your own Cursor sign-in, so it only runs chats you are in. Pick another coding engine for background work.'
export const HINT = "Boathouse cannot make Cursor ask before it runs a command or edits a file: Cursor decides that itself, and its shell runs in Cursor's sandbox. Say in one line what you are about to do before you do it, and keep shell commands few and focused."
const CAP = 20_000

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {})
/** realpath, resolving only the part that exists (a file about to be created still lives under its real parent). */
const real = (p: string): string => { try { return fs.realpathSync(p) } catch { const d = path.dirname(p); return d === p ? p : path.join(real(d), path.basename(p)) } }
const inside = (cwd: string, p: string): boolean => { const c = real(path.resolve(cwd)), r = real(path.resolve(cwd, p)); return r === c || r.startsWith(c + path.sep) }
const clip = (s: string): string => (s.length > CAP ? `${s.slice(0, CAP)}\n[cut]` : s)

/** A turn failure in plain words; an auth failure also says how to sign in. */
export function failure(e: { message?: string; code?: string; name?: string; status?: number } | null | undefined): string {
  const msg = e?.message || 'Cursor failed'
  const code = e?.code ?? ''
  if (e?.name === 'AuthenticationError' || e?.status === 401 || /unauthenticated|unauthorized/i.test(code)) return `${msg}. ${SIGNED_OUT}`
  if (e?.name === 'RateLimitError' || e?.status === 429 || /^(resource_exhausted|rate_limited|\w*_usage_limit)/i.test(code)) return `Cursor usage limit reached: ${msg}`
  return msg
}

/** What the runner and the cards read for one Cursor tool call: the Claude-named tool and an input shaped for it. Unknown tools and odd args fall through, never throw. */
export function toolUse(cwd: string, name: string, args: unknown): { name: string; input: Record<string, unknown> } {
  const a = obj(args)
  const file = (p: unknown): string => (str(p) ? path.resolve(cwd, str(p)) : '')
  switch (name) {
    case 'shell': {
      const wd = str(a.workingDirectory)
      const command = str(a.command)
      return { name: 'Bash', input: { command: wd && path.resolve(cwd, wd) !== path.resolve(cwd) ? `cd ${path.resolve(cwd, wd)} && ${command}` : command } }
    }
    case 'write': return { name: 'Write', input: { file_path: file(a.path), content: str(a.fileText) } }
    case 'edit': return { name: 'Edit', input: { file_path: file(a.path), old_string: '', new_string: '' } }
    case 'delete': return { name: 'Bash', input: { command: `rm ${file(a.path)}` } }
    case 'read': return { name: 'Read', input: { file_path: file(a.path) } }
    case 'ls': return { name: 'LS', input: { path: file(a.path || a.targetDirectory) || cwd } }
    case 'grep': return { name: 'Grep', input: { pattern: str(a.pattern), path: file(a.path) || cwd } }
    case 'glob': return { name: 'Glob', input: { pattern: str(a.globPattern), path: file(a.targetDirectory) || cwd } }
    case 'webSearch': return { name: 'WebSearch', input: { query: str(a.query || a.searchTerm) } }
    case 'webFetch': return { name: 'WebFetch', input: { url: str(a.url) } }
    default: return { name: name ? `cursor_${name.replace(/[^\w-]/g, '_').slice(0, 40)}` : 'cursor_tool', input: a }
  }
}

/**
 * Cursor's SDK has no approval callback, so nothing can be asked before a command or edit. What Boathouse can still do is stop a run the moment one of its own floors is crossed:
 * a force push or hard reset, or a file edit outside the session folder (the sandbox should stop both; this notices if it did not). Detect and stop, not prevent.
 */
export function tripwire(cwd: string, t: { name: string; input: Record<string, unknown> }): string | undefined {
  if (t.name === 'Bash' && forceOrReset(str(t.input.command))) return 'a force push or hard reset'
  const p = str(t.input.file_path)
  if ((t.name === 'Write' || t.name === 'Edit') && p && !inside(cwd, p)) return `an edit outside the session folder (${p})`
}

/** A tool_result body from a finished Cursor tool call (shell: stdout and stderr; others: the SDK's own result, as text). */
function resultText(r: unknown): { text: string; error: boolean } {
  const x = obj(r)
  const err = x.status === 'error' || x.status === 'failure' || typeof x.error === 'string'
  const v = obj(x.value ?? x.success ?? x)
  if (typeof v.stdout === 'string' || typeof v.stderr === 'string') return { text: clip(`${str(v.stdout)}${str(v.stderr)}`), error: err || (typeof v.exitCode === 'number' && v.exitCode !== 0) }
  const t = typeof r === 'string' ? r : JSON.stringify(x.value ?? x.error ?? r ?? '')
  return { text: clip(t ?? ''), error: err }
}

/** Test seam: where the SDK is looked up and how the worker starts. */
export const deps = { resolve: resolveSdk, start: startWorker }

/**
 * The Cursor engine as an SDK-shaped query: one worker process per session runs `@cursor/sdk` (local agent, sandbox on, Auto-review on, repo settings unloaded), and its
 * stream becomes the messages the runner already reads. `options.canUseTool` is never asked, because Cursor never asks: see CodeEngine.enforcesAsk (false) and tripwire().
 */
export function cursorQuery(ctx: Ctx, rec: Rec, { prompt, options }: { prompt: AsyncIterable<SDKUserMessage>; options: Options }): Query {
  const out = new Chan<SDKMessage>()
  const cwd = options.cwd ?? rec.cwd
  const seen = new Set<string>()
  const queue: string[] = []
  let worker: Worker | undefined
  let tid = ''
  let closed = false
  let busy = false
  let turnAt = Date.now()
  let lastText = ''
  let tripped = ''
  let opened: ((v: void) => void) | undefined

  const msg = (m: Record<string, unknown>): void => out.push({ uuid: randomUUID(), session_id: tid, ...m } as unknown as SDKMessage)
  const assistant = (block: Record<string, unknown>): void => msg({ type: 'assistant', parent_tool_use_id: null, message: { id: randomUUID(), type: 'message', role: 'assistant', model: rec.model ?? 'cursor', content: [block], stop_reason: null, usage: {} } })
  const toolResult = (id: string, content: string, isError: boolean): void => msg({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } })
  const result = (o: { subtype: string; error?: string; empty?: boolean }): void => {
    msg({ type: 'result', subtype: o.subtype, is_error: false, ...(o.error ? { errors: [o.error] } : {}), result: lastText, num_turns: o.empty ? 0 : 1, total_cost_usd: 0, duration_ms: Date.now() - turnAt, modelUsage: {}, usage: {} }) // Cursor reports tokens here, not dollars
    lastText = ''
  }
  const fail = (e: unknown): void => { if (closed) return; closed = true; out.fail(e instanceof Error ? e : new Error(errMsg(e))); worker?.kill(); opened?.() } // the runner does not close a query that threw: its worker must not outlive it
  const send = (text: string): void => { busy = true; turnAt = Date.now(); tripped = ''; worker!.write({ op: 'send', text }) }

  /** One stream message from the SDK; anything that is not the shape we know is skipped, never fatal. */
  function onStream(m: Record<string, any>): void {
    if (m.type === 'assistant') {
      for (const b of Array.isArray(obj(m.message).content) ? obj(m.message).content : []) if (obj(b).type === 'text' && str(obj(b).text).trim()) { lastText = str(obj(b).text); assistant({ type: 'text', text: lastText }) }
    } else if (m.type === 'tool_call' && str(m.call_id)) {
      const id = str(m.call_id)
      if (!seen.has(id)) {
        seen.add(id)
        const t = toolUse(cwd, str(m.name), m.args)
        assistant({ type: 'tool_use', id, ...t })
        const why = tripwire(cwd, t)
        if (why && !tripped) { tripped = `Stopped: Cursor started ${why}, which Boathouse never allows. Cursor decides what to ask, so this was caught as it began, not before.`; worker?.write({ op: 'cancel' }); options.stderr?.(`${tripped}\n`) }
      }
      if (m.status === 'completed' || m.status === 'error') {
        const r = resultText(m.result)
        if (r.text) options.stderr?.(`${r.text}${r.text.endsWith('\n') ? '' : '\n'}`) // a command's output goes to the session terminal
        toolResult(id, r.text, r.error || m.status === 'error')
      }
    }
  }

  function onEvent(m: Record<string, any>): void {
    switch (m.ev) {
      case 'ready': tid = str(m.agentId); opened?.(); opened = undefined; break
      case 'msg': onStream(obj(m.m)); break
      case 'log': if (str(m.text)) options.stderr?.(str(m.text)); break
      case 'result': {
        busy = false
        const u = obj(m.usage)
        if (typeof u.inputTokens === 'number' || typeof u.outputTokens === 'number') rec.tokens = { input: Math.max(0, (u.inputTokens ?? 0) - (u.cacheReadTokens ?? 0)), output: (u.outputTokens ?? 0) + (u.reasoningTokens ?? 0), cacheRead: u.cacheReadTokens ?? 0, cacheWrite: u.cacheWriteTokens ?? 0 } // tokens only: no ctx.usage.record, the billing source is the owner's own Cursor sign-in
        if (tripped) result({ subtype: 'error_during_execution', error: tripped })
        else if (m.status === 'cancelled') result({ subtype: 'error_during_execution', empty: true }) // the owner's own interrupt: the runner reads it as one
        else if (m.status === 'error') result({ subtype: 'error_during_execution', error: failure(obj(m.error)) })
        else result({ subtype: 'success' })
        const next = queue.shift()
        if (next !== undefined && !closed) send(next)
        break
      }
      case 'error': {
        if (m.code === 'signed_out') return fail(new Error(SIGNED_OUT))
        if (m.code === 'not_installed') return fail(new Error(NOT_INSTALLED))
        if (m.name === 'AgentNotFoundError') return fail(new Error('That Cursor session no longer exists in Cursor. Start a new session.'))
        fail(new Error(failure(m)))
      }
    }
  }

  async function boot(): Promise<void> {
    if (!deps.resolve()) throw new Error(NOT_INSTALLED)
    // Cursor runs on the owner's own sign-in (a subscription): attended chats only, before anything starts.
    if (rec.source !== 'user') throw new NeedsUnattendedModel(ATTENDED_ONLY)
    worker = deps.start('session', cwd, options.env ?? process.env, { onStderr: options.stderr })
    rec.pid = worker.pid
    if (closed) return void worker.kill() // Stop came while it was starting
    void worker.exited.then((code) => fail(new Error(`Cursor stopped unexpectedly (status ${code})`)))
    worker.onLine((l) => { const m = parseLine(l); if (m) onEvent(m) }) // a line that is not an event is ignored
    const ready = new Promise<void>((r) => { opened = r })
    worker.write({ op: 'open', cwd, ...(options.resume ? { resume: options.resume } : {}), ...((options.model ?? ctx.agents.get(rec.agentId)?.model) ? { model: String(options.model ?? ctx.agents.get(rec.agentId)?.model).replace(/^cursor:/, '') } : {}) })
    await ready
    if (closed) return
    msg({ type: 'system', subtype: 'init', model: rec.model ?? 'cursor', cwd, tools: [], mcp_servers: [], apiKeySource: 'none', permissionMode: 'default' })
    for await (const m of prompt) {
      if (closed) return
      const c = m.message.content
      const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x === 'object' && (x as { type?: string }).type === 'text' ? String((x as { text?: unknown }).text ?? '') : '')).join('') : ''
      // The SDK takes one run at a time: a message while a turn runs waits for the next one.
      if (busy) queue.push(text); else send(text)
    }
  }

  function interrupt(): Promise<void> {
    if (busy) worker?.write({ op: 'cancel' })
    return Promise.resolve()
  }
  function close(): void {
    if (closed) return
    closed = true
    worker?.kill()
    out.close()
  }

  options.abortController?.signal.addEventListener('abort', close)
  void boot().catch((e) => fail(e))
  return { next: () => out.next(), return: async () => (close(), { value: undefined, done: true as const }), throw: async (e: unknown) => (close(), Promise.reject(e)), [Symbol.asyncIterator]() { return this }, interrupt, close } as unknown as Query
}
