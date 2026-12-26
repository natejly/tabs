import { randomUUID } from 'node:crypto'
import { CHATGPT_WORKSPACE_LIMIT_LINE, isChatGptWorkspaceLimit } from '@boathouse/protocol'
import { launchOfAsync } from '../claude-code/enginelaunch.js'
import fs from 'node:fs'
import path from 'node:path'
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { ConfigError } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { sampleSuggestion } from './suggest.js'
import { errMsg } from '../../util.js'
import { endGoal, goalFromCodex, goalOf } from '../claude-code/goal.js'
import { save } from '../claude-code/save.js'
import { codexSkillArgs } from '../claude-code/commands.js'
import { toCodexInput } from '../claude-code/attachmap.js'
import { profileEnv } from '../claude-code/profiles.js'
import { real } from '../claude-code/realpath.js'
import { gitDirOf, isScratchDir } from '../claude-code/scratch.js'
import { machineLabel } from '../claude-code/machines.js'
import { dropRemoteTmp, remoteBinPath, remoteDirs, remoteEnv, startRemoteEngine } from '../claude-code/remoteengine.js'
import { config, originOf, type Rec } from '../claude-code/store.js'
import { Chan } from './chan.js'
import { appServerArgs, codexEnv, NOT_INSTALLED, notInstalledOn, resolveCodex, SIGN_IN_HINT, SIGNED_OUT, startServer, type Server } from './cli.js'
import { matchListedModel, type Listed } from './models.js'
import { mcpApprovalCall, asksEscalation, commandCall, mcpCall, outsideSandbox, patchCalls, toolUse, type GateCall, type RawTurn } from './perm.js'
import { PROFILE, profileConfig } from './profile.js'
import { TurnConfig } from './switch.js'
import { spawnResult, spawnUse, SubAgents } from './subagents.js'
import { any, noteLimits, resetAtOf, TokenMeter } from './usage.js'
import { handshake, Rpc, RpcError, type Notification, type ServerRequest } from './rpc.js'
import { codexSandboxNote } from '../claude-code/sandboxfix.js'
import { liveOutput } from '../claude-code/liveoutput.js'
import { KNOWN_NOTICES } from './notices.js'
import { capsOf } from '../../providers/caps.js'
import { addAside, imageRow, isCompact } from './extras.js'

/** The thread's rules. `untrusted`: Codex asks before every command except its own short list of read-only ones, and before every patch. The file rules are the `boathouse` permission profile (profile.ts), which an approved command stays inside; `sandbox: workspace-write` is never used, because an approved command under it runs with NO sandbox. Never `never`, never full access. */
/** Codex's MCP tool approval arrives as a question with this id prefix. */
/** Boathouse's own browser server (the name browsermcp.ts gives it). */
const BROWSER_SERVER = 'boathouse'
const MCP_APPROVAL = 'mcp_tool_call_approval'
/** What a free-text question's two card options say; picking one as it is means no answer. */
const STOCK = ['No preference', 'Decide for me']
export const APPROVAL_POLICY = 'untrusted'
/** The profile is not confirmed (no `activePermissionProfile`): nothing starts. */
/** Under the profile .git is read-only and the network is off: Boathouse (the Git tab) commits, pushes and opens the PR, not Codex. */
/**
 * Codex is the one engine with a developer note for an owner-started session, although owner sessions are otherwise plain (Claude Code gets no prompt changes, the owner asked for that).
 * Its sandbox makes .git read-only, so without this a plain "commit this" fails with a confusing permission error; the note sends the owner to /commit and /pr, which Tabs runs itself.
 */
export const OWNER_GIT_NOTE = '.git is read-only in this sandbox, so you cannot commit, push or open a pull request. If the user asks for one of those, tell them to type /commit or /pr in the message box and Tabs will do it.'
export const GIT_NOTE = 'Tabs handles git commits, pushes and pull requests for this session. Do not run git commit, git push, git checkout, git branch or any command that writes .git; leave your changes in the working tree and say what changed.'
export const PROFILE_REFUSED = 'Tabs did not start Codex: Codex did not confirm the Tabs file-access profile, so a command it runs could reach any file. Update Codex (`brew upgrade codex`), or, if this session is open in another Codex window or app, close it there, then start again.'
export const ATTENDED_ONLY = 'Codex with a ChatGPT sign-in only runs attended chats; sign in with an API key (`codex login --with-api-key` in Terminal) or pick another coding engine for background work.'

const text = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x === 'object' && (x as { type?: string }).type === 'text' ? String((x as { text?: unknown }).text ?? '') : '')).join('') : '')
const promptText = (m: SDKUserMessage): string => text(m.message.content)

/** The sentence the owner sees for a usage limit: one short line without the word "error" (the desktop shows any stored error over 160 characters, or one with that word, as "Something went wrong."). Codex's own long text goes to stderr. */
export const USAGE_LIMIT = 'Codex usage limit reached.'
/** `Codex usage limit reached. Resets at <ISO>` (the runner's limit wait reads that shape, retry.ts resetAt). */
export const usageLimitLine = (at?: number): string => (at && Number.isFinite(at) ? `${USAGE_LIMIT} Resets at ${new Date(at).toISOString()}` : USAGE_LIMIT)

/** What a failed turn stores for a usage limit: the workspace cap has no reset time (the admin raises it, "Copy request for admin" in the session), a personal limit says when it lifts. */
export const limitLine = (e: { message?: string } | null | undefined, at?: number): string => (isChatGptWorkspaceLimit(e?.message) ? CHATGPT_WORKSPACE_LIMIT_LINE : usageLimitLine(at))

/** A turn failure in plain words; an auth failure also says how to sign in. */
export function failure(e: { message?: string; codexErrorInfo?: unknown } | null | undefined): string {
  const info = typeof e?.codexErrorInfo === 'string' ? e.codexErrorInfo : ''
  const msg = e?.message || 'Codex failed'
  if (info === 'unauthorized') return `${msg}. ${SIGN_IN_HINT}`
  if (info === 'usageLimitExceeded') return limitLine(e) // Codex's own text (often 150+ characters) goes to stderr at the call site
  return msg
}

/** Test seam: where the CLI is looked up and how the server starts. */
export const deps = { resolve: resolveCodex, start: startServer }
/** What the RPC layer and the session need of a server process: a local `codex app-server` or one on another computer. */
type Wire = Pick<Server, 'exited' | 'kill' | 'write' | 'onLine'> & { pid?: number }

/**
 * The Codex engine as an SDK-shaped query: one `codex app-server` per session, its notifications turned into the messages the runner already reads.
 * Every approval Codex asks for goes to `options.canUseTool` (the gate); nothing is answered any other way. Codex runs with `approvalPolicy: untrusted`
 * under the `boathouse` permission profile (see APPROVAL_POLICY, profile.ts): Skip permissions is the gate's to apply, never a Codex flag.
 */
export function codexQuery(ctx: Ctx, rec: Rec, { prompt, options }: { prompt: AsyncIterable<SDKUserMessage>; options: Options }): Query {
  const out = new Chan<SDKMessage>()
  const cwd = options.cwd ?? rec.cwd
  const asks = new Set<AbortController>()
  const items = new Map<string, Record<string, any>>()
  const raw = new Map<string, RawTurn>() // turn id -> what the model's own tool calls showed (only a thread started by us streams them)
  const byRequest = new Map<string, AbortController>() // request id -> its open gate ask
  const approved = new Map<string, string>() // approval id -> the gate calls the owner allowed, so a request that is asked twice shows one card
  let server: Wire | undefined
  const away = rec.remote ? rec.machineId : undefined // the computer this runs on, when it is not the server
  let awayHome: string | undefined // that computer's HOME: where the deny list's secret folders are
  let oursOn = false // our `boathouse` browser server is in this thread's config (else a server of that name is the owner's)
  let tmp = ''
  let rpc: Rpc | undefined
  let tid = ''
  let turnId = ''
  /** Turns that have completed. A `turn/start` reply can arrive in the same chunk as that turn's own `turn/completed`, so a reply id is only taken while its turn is still open (else `turnId` would stay set for a turn that is over, and nothing would ever end the next wait). */
  const finished = new Set<string>()
  const open = (id: string | undefined): void => { if (id && !finished.has(id)) turnId = id }
  let closed = false
  let turnAt = Date.now()
  let lastText = ''
  let told = false // the sandbox fix, said once per run
  let interrupting = false
  let starting = false // a turn/start is in flight: its turn id is not known yet
  let stopRequested = false // a Stop that landed in that window
  const subs = new SubAgents(() => tid)
  const meter = new TokenMeter(!!options.resume, () => tid) // a resumed thread's first total holds earlier spend: baseline only
  const turnCfg = new TurnConfig(rec.effort)
  const spawned = new Set<string>() // spawn calls already drawn as a row
  let streaming = '' // the reply item whose deltas are on the tab's live stream
  const aside = new Set<string>() // async messages: said beside the turn, never its answer
  let compacting = false // the owner's /compact is waiting for Codex
  let compacted = '' // the turn whose compaction already has its row
  let offered: Listed[] = [] // what `model/list` returned, for a mid-session switch
  let billing: 'subscription' | 'api_key' = 'api_key'
  let curModel = rec.model ?? 'codex'
  let curTier = rec.fast ? 'fast' : '' // the service speed the ledger tags this thread's turns with

  const msg = (m: Record<string, unknown>): void => out.push({ uuid: randomUUID(), session_id: tid, ...m } as unknown as SDKMessage)
  const assistant = (block: Record<string, unknown>, parent: string | null = null): void => msg({ type: 'assistant', parent_tool_use_id: parent, message: { id: randomUUID(), type: 'message', role: 'assistant', model: rec.model ?? 'codex', content: [block], stop_reason: null, usage: {} } })
  const row = (event: object): void => msg({ type: 'tabs_event', event })
  const stream = (event: Record<string, unknown>): void => msg({ type: 'stream_event', parent_tool_use_id: null, event })
  const note = (t: string): void => row({ kind: 'note', text: t })
  function didCompact(turn: unknown): void {
    if (compacted !== String(turn ?? '')) { compacted = String(turn ?? ''); note('Conversation compacted') }
    if (compacting && !turnId) { compacting = false; result({ subtype: 'success', empty: true }) } // a Codex that compacts outside a turn: nothing else ends the wait
  }
  function offer(id: string, list: Parameters<typeof addAside>[3]): void { const q = addAside(ctx, rec, id, list); if (q) note(`Codex asked, and kept working: ${q}`) }
  const toolResult = (id: string, content: string, isError: boolean): void => msg({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } })
  const result = (o: { subtype: string; error?: string; empty?: boolean }): void => {
    msg({ type: 'result', subtype: o.subtype, is_error: false, ...(o.error ? { errors: [o.error] } : {}), result: lastText, num_turns: o.empty ? 0 : 1, total_cost_usd: 0, duration_ms: Date.now() - turnAt, modelUsage: {}, usage: {} }) // Codex reports tokens, not dollars
    lastText = ''
  }
  /** Everything that holds a process or a decision: the server (SIGKILL: it and the commands it started), the gate asks in flight. */
  const teardown = (): void => { for (const c of asks) c.abort(); server?.kill(); if (tmp) { if (away) dropRemoteTmp(ctx, away, tmp); else fs.rmSync(tmp, { recursive: true, force: true }) } }
  // fatal: a deliberate stop (gate integrity, sign-in, unreadable output); the runner must not restart it. Only `crash` (the process died) may be restarted.
  const fail = (e: unknown, crash = false): void => { if (closed) return; closed = true; rpc?.failAll(new Error('closed')); out.fail(Object.assign(e instanceof Error ? e : new Error(errMsg(e)), crash ? {} : { fatal: true })); teardown() } // the runner does not close a query that threw: its server must not outlive it

  /** Only OUR browser server may carry the exact name the early allow in prompts.ask matches; an owner's server of the same name (ours was dropped) is gated under another one, so it gets the normal card. */
  const named = (g: GateCall): GateCall => (oursOn || !g.toolName.startsWith(`mcp__${BROWSER_SERVER}__`) ? g : { ...g, toolName: g.toolName.replace(`mcp__${BROWSER_SERVER}__`, `mcp__${BROWSER_SERVER}(owner)__`) })
  /** One gate decision; a throw or an abort is a denial. */
  async function gate(g: GateCall, id: string, reqId?: number | string, agent?: string): Promise<{ behavior: 'allow' } | { behavior: 'deny'; message: string }> {
    const ctl = new AbortController()
    asks.add(ctl)
    if (reqId !== undefined) byRequest.set(String(reqId), ctl) // `serverRequest/resolved` closes the card of a question Codex no longer waits for
    try { return (await options.canUseTool!(g.toolName, g.input, { signal: ctl.signal, toolUseID: id, ...(agent ? { agentID: agent } : {}), suggestions: [] } as never)) as { behavior: 'allow' } | { behavior: 'deny'; message: string } } catch (e) { return { behavior: 'deny', message: `Tabs could not decide: ${errMsg(e)}` } } finally { asks.delete(ctl); if (reqId !== undefined) byRequest.delete(String(reqId)) }
  }
  /** All calls must be allowed; the first denial wins and nothing after it is asked. */
  async function allowAll(calls: GateCall[], id: string, reqId?: number | string, agent?: string): Promise<boolean> {
    const key = JSON.stringify(calls)
    if (approved.get(id) === key) return true
    for (const g of calls) if ((await gate(g, id, reqId, agent)).behavior !== 'allow') return false
    if (closed) return false
    approved.set(id, key)
    return true
  }

  /**
   * Codex's `item/tool/requestUserInput`. Three kinds:
   *  - An MCP tool approval (question id `mcp_tool_call_approval…`, options Allow / Allow for this session / Allow and don't ask me again) is the MCP gate
   *    (`mcp__server__tool`, never auto-allowed). Only "Allow" is ever answered, and only on an allow; the session and always options are never sent, because they
   *    make Codex remember the approval.
   *  - A secret question is never drawn, and a question that does not block (`isBlocking: false`) is not held up: both get no answer.
   *  - Anything else is asked as Claude's AskUserQuestion (a question card in chat and in the tab; only the owner answers). Answers go back keyed by question id.
   *    A question with fewer than two options (free text) gets two stock ones, because the card needs 2-4; the card's "Other" box takes the real answer, and a
   *    stock option picked as it is means no answer.
   */
  async function askUser(r: ServerRequest): Promise<unknown> {
    const p = r.params
    const qs = (Array.isArray(p.questions) ? p.questions : []).slice(0, 4) as { id?: string; header?: string; question?: string; isSecret?: boolean; options?: { label?: string }[] | null }[]
    if (!qs.length) return { answers: {} }
    const mcp = qs.find((q) => String(q.id ?? '').startsWith(MCP_APPROVAL))
    if (mcp) {
      const allow = (mcp.options ?? []).find((o) => o.label === 'Allow')
      const ok = !!allow && (await allowAll([named(mcpApprovalCall(p, mcp, typeof p.itemId === 'string' ? items.get(p.itemId) : undefined))], `mcpq:${r.id}`, r.id))
      return { answers: ok ? { [String(mcp.id)]: { answers: ['Allow'] } } : {} }
    }
    if (qs.some((q) => q.isSecret)) return { answers: {} }
    if (p.isBlocking === false) { offer(`ask-${String(p.itemId ?? r.id)}`, qs); return { answers: {} } } // answered later as a message
    const seen = new Set<string>()
    const questions = qs.map((q, i) => {
      const options = (q.options ?? []).map((o) => ({ label: String(o.label ?? '').slice(0, 80) })).filter((o) => o.label).slice(0, 4)
      while (options.length < 2) options.push({ label: options.length ? STOCK[1]! : STOCK[0]! })
      let text = String(q.question ?? '').slice(0, 290) || `Question ${i + 1}`
      for (let n = 2; seen.has(text); n++) text = `${String(q.question ?? '').slice(0, 280)} (${n})` // the SDK shape keys answers by text: two questions never share one
      seen.add(text)
      return { header: String(q.header ?? '').slice(0, 24), question: text, options }
    })
    const g = await gate({ toolName: 'AskUserQuestion', input: { questions } }, `ask:${r.id}`, r.id)
    if (g.behavior !== 'allow') return { answers: {} }
    const given = ((g as { updatedInput?: { answers?: Record<string, string> } }).updatedInput?.answers ?? {})
    return { answers: Object.fromEntries(qs.map((q, i) => { const a = String(given[questions[i]!.question] ?? ''); return [String(q.id ?? i), { answers: a && !STOCK.includes(a) ? [a] : [] }] })) }
  }

  async function onRequest(r: ServerRequest): Promise<unknown> {
    const p = r.params
    const item = typeof p.itemId === 'string' ? items.get(p.itemId) : undefined
    const th = typeof p.threadId === 'string' && p.threadId !== tid ? p.threadId : undefined
    const sub = th ? subs.parent(th) ?? th : undefined // a sub-agent's approval: the card says whose it is (its spawn call names it; plan.ts subOf)
    switch (r.method) {
      // Never acceptForSession or an exec-policy amendment. A command that may leave the sandbox is a distinct floor card (perm.ts outsideSandbox): accept is the only approve there is, and it runs as asked.
      case 'item/commandExecution/requestApproval': return { decision: (await allowAll([commandCall(cwd, p, item, outsideSandbox(p, raw.get(String(p.turnId)) ?? { seen: false, escalated: false }))], String(p.approvalId ?? p.itemId), undefined, sub)) ? 'accept' : 'decline' }
      case 'item/fileChange/requestApproval': return { decision: (await allowAll(patchCalls(cwd, p, item, tmp), String(p.itemId), undefined, sub)) ? 'accept' : 'decline' }
      case 'mcpServer/elicitation/request': return { action: (await allowAll([named(mcpCall(p))], `mcp:${String(p.serverName)}:${r.id}`)) ? 'accept' : 'decline', content: null, _meta: null }
      case 'item/permissions/requestApproval': return { permissions: {}, scope: 'turn' } // extra network or filesystem access: not granted
      case 'item/tool/requestUserInput': return askUser(r)
      // The legacy (v1) approval requests fail closed.
      case 'execCommandApproval': case 'applyPatchApproval': return { decision: 'denied' }
      default: throw new RpcError(-32601, `Tabs does not handle ${r.method}`)
    }
  }

  /** Rows for an item. `parent` = the spawn call whose sub-agent made it (null: the session's own). */
  function itemStarted(it: Record<string, any>, parent: string | null): void {
    items.set(it.id, it)
    if (it.type === 'agentMessage' && it.delivery === 'async') aside.add(it.id)
    if (it.type === 'collabAgentToolCall') return spawnedRow(it, parent)
    if (it.type === 'subAgentActivity') { if (it.kind === 'started') replay(subs.link(String(it.agentThreadId))); return }
    for (const t of toolUse(cwd, it)) assistant({ type: 'tool_use', ...t }, parent)
  }
  function spawnedRow(it: Record<string, any>, parent: string | null): void {
    if (it.tool !== 'spawnAgent') return // wait / sendInput / closeAgent: no row of their own
    if (!spawned.has(it.id)) { spawned.add(it.id); assistant({ type: 'tool_use', ...spawnUse(it) }, parent) }
    replay(subs.spawn(it))
  }
  function itemDone(it: Record<string, any>, parent: string | null): void {
    items.set(it.id, it)
    if (it.type === 'collabAgentToolCall') {
      if (it.tool !== 'spawnAgent') return
      spawnedRow(it, parent)
      const r = spawnResult(it)
      if (it.status !== 'inProgress') toolResult(it.id, r.text, r.isError)
    }
    else if (it.type === 'agentMessage' && it.delivery === 'async' && it.questions?.length && !parent) offer(it.id, it.questions.map((q: { title?: unknown; options?: unknown }) => ({ question: q.title, options: q.options })))
    else if (it.type === 'agentMessage' && typeof it.text === 'string' && it.text.trim()) {
      if (parent) assistant({ type: 'thinking', thinking: it.text }, parent) // a sub-agent's words: its group's detail, never the session's answer
      else { if (it.delivery !== 'async') lastText = it.text; assistant({ type: 'text', text: it.text }) }
    }
    else if (it.type === 'plan' && !parent && typeof it.text === 'string' && it.text.trim()) { // a proposed plan: the turn ends after it, so the tab's plan card answers with a message
      const id = `plan-${it.id ?? randomUUID()}`
      assistant({ type: 'tool_use', id, name: 'ExitPlanMode', input: { plan: it.text } })
      toolResult(id, 'Plan proposed. Waiting for the owner.', false)
    }
    else if (it.type === 'commandExecution') {
      const out = String(it.aggregatedOutput ?? ''), failed = it.status !== 'completed' || (typeof it.exitCode === 'number' && it.exitCode !== 0)
      const fix = failed ? codexSandboxNote(out) : undefined
      toolResult(it.id, fix ? `${out}\n\n${fix}` : out, failed)
      if (fix && !told) { told = true; assistant({ type: 'text', text: fix }) } // once, in the open: a tool row stays folded
    }
    else if (it.type === 'fileChange') toolUse(cwd, it).forEach((t) => toolResult(t.id, it.status === 'completed' ? 'Applied' : `Not applied (${it.status})`, it.status !== 'completed'))
    else if (it.type === 'imageGeneration') { const media = imageRow(ctx, rec, it); if (media) row(media); else if (it.failure) note('Codex could not make the image') }
    else if (it.type === 'contextCompaction' && !parent) didCompact(turnId)
    else if (it.type === 'mcpToolCall' || it.type === 'webSearch') toolResult(it.id, JSON.stringify(it.result ?? it.error ?? ''), !!it.error)
  }
  /** Notifications held for a thread that just got linked to its spawn call. */
  function replay(linked: { notes: Notification[] }[]): void { for (const l of linked) for (const n of l.notes) onNote(n) }
  /** Cumulative totals -> this thread's delta, added to the session's tokens. The turn's sum goes to the usage ledger when it ends. */
  function tokens(thread: string, total: Record<string, number> | undefined, usage?: { last?: Record<string, number>; modelContextWindow?: number }): void {
    if (!total) return
    const used = usage?.last?.totalTokens, max = (usage?.modelContextWindow && usage.modelContextWindow > 0 ? usage.modelContextWindow : undefined) ?? (curModel && curModel !== 'codex' ? capsOf(`openai:${curModel}`).contextWindow : undefined) // the main thread's last call is what the next one carries: the context dial; Codex's own window, else the shared table
    if (thread === tid && used && max && max > 0) rec.context = { pct: Math.min(100, Math.round((used / max) * 100)), tokens: used, max }
    const dt = meter.add(thread, total)
    const t = rec.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    rec.tokens = { input: t.input + dt.input, output: t.output + dt.output, cacheRead: t.cacheRead + dt.cacheRead, cacheWrite: t.cacheWrite + dt.cacheWrite }
  }
  /** A Codex turn's spend, once, when it ends: a ChatGPT sign-in is the owner's own plan (recorded at no cost), an API key is metered. */
  function ledger(): void {
    const spent = meter.take()
    if (!any(spent)) return
    try { ctx.usage.record({ agentId: rec.agentId, source: 'codex', model: `openai:${curModel || 'codex'}`, tokens: { ...spent, serverTools: 0 }, billing, sessionId: rec.id, tier: curTier }) } catch { /* the ledger never fails a turn */ }
  }
  /** `turn/start` with whatever model or effort switch is waiting; it stays on the thread for the turns after. */
  const turnParams = (input: unknown): Record<string, unknown> => {
    const c = turnCfg.take()
    if (c.model) curModel = c.model
    if (c.serviceTier) curTier = c.serviceTier === 'default' ? '' : c.serviceTier // stays on the thread for the turns after, so the ledger tags them
    const ok = offered.find((m) => (m.model ?? m.id) === curModel)?.supportedReasoningEfforts?.map((e) => e.reasoningEffort) // an effort the model does not list is dropped: Codex would reject the whole turn
    if (c.effort && ok?.length && !ok.includes(c.effort)) delete c.effort
    return { threadId: tid, input, ...c }
  }
  /** Mid-session switch (modelswitch.ts): applied on the next turn. A model Codex does not list is refused. */
  function setTurnConfig(c: { model?: string; effort?: string; serviceTier?: string }): void {
    let model = c.model
    if (model && offered.length) {
      const hit = matchListedModel(offered, model)
      if (!hit.model) throw new Error(`Codex does not offer ${model}`)
      model = hit.model
    }
    turnCfg.set({ ...(model ? { model } : {}), ...(c.effort ? { effort: c.effort } : {}), ...(c.serviceTier ? { serviceTier: c.serviceTier } : {}) })
  }

  const unseen = new Set<string>()
  function onNote({ method, params: d }: Notification): void {
    if (method === 'rawResponseItem/completed' && typeof d.turnId === 'string') { // before the thread filter: a sub-agent's turn is judged by its own calls too
      const r = raw.get(d.turnId) ?? { seen: false, escalated: false }
      r.seen = true
      if (asksEscalation(d.item)) r.escalated = true // for the rest of the turn: a call and its approval cannot be paired, so over-warning beats under-warning
      raw.set(d.turnId, r)
      return
    }
    if (method === 'thread/started') return void replay(subs.started(d.thread))
    if (method === 'item/commandExecution/outputDelta' && typeof d.itemId === 'string' && typeof d.delta === 'string') liveOutput(ctx, rec.id, d.itemId, d.delta) // any thread: the running row shows it
    if (method === 'account/rateLimits/updated') return noteLimits(rec.id, d)
    if (method === 'thread/tokenUsage/updated') return tokens(typeof d.threadId === 'string' ? d.threadId : tid, d.tokenUsage?.total, d.tokenUsage) // any thread: a sub-agent's tokens are spend too
    if (d.threadId && d.threadId !== tid) { // a sub-agent's thread: its rows go under the spawn call that made it
      const parent = subs.parent(d.threadId)
      if (parent === undefined) subs.hold(d.threadId, { method, params: d })
      else if (method === 'item/started') itemStarted(d.item, parent)
      else if (method === 'item/completed') itemDone(d.item, parent)
      return
    }
    switch (method) {
      case 'thread/goal/updated': { // Codex's own report: the pin follows it, and a finished goal unpins
        const g = d.goal as { objective?: string; status?: string } | undefined
        const next = goalFromCodex(rec.goal, g)
        if (next) { rec.goal = next; delete rec.lastGoal } else if (g?.status === 'complete') endGoal(rec, 'met')
        save(ctx, rec, true)
        break
      }
      case 'thread/goal/cleared': endGoal(rec, 'cleared'); save(ctx, rec, true); break
      case 'turn/started': turnAt = Date.now(); open(d.turn?.id); interrupting = false; break
      case 'item/started': itemStarted(d.item, null); break
      case 'serverRequest/resolved': byRequest.get(String(d.requestId))?.abort(); break // Codex stopped waiting (answered elsewhere, timed out, interrupted): the open card closes
      case 'turn/plan/updated': { // the checklist: the same TodoWrite row the other engines draw
        const plan = (Array.isArray(d.plan) ? d.plan : []) as { step?: string; status?: string }[]
        if (!plan.length) break
        const id = `plan-${randomUUID()}`
        assistant({ type: 'tool_use', id, name: 'TodoWrite', input: { todos: plan.map((e) => ({ content: String(e.step ?? ''), activeForm: String(e.step ?? ''), status: e.status === 'inProgress' ? 'in_progress' : e.status === 'completed' ? 'completed' : 'pending' })) } })
        toolResult(id, 'Plan updated', false)
        break
      }
      case 'item/commandExecution/outputDelta': if (typeof d.delta === 'string') options.stderr?.(d.delta); break // streams into the session's terminal
      case 'item/completed': itemDone(d.item, null); break
      case 'item/agentMessage/delta': { // the reply as it is written; the finished item replaces it
        if (typeof d.delta !== 'string' || aside.has(d.itemId)) break
        if (d.itemId !== streaming) { streaming = d.itemId; stream({ type: 'message_start' }) }
        stream({ type: 'content_block_delta', delta: { type: 'text_delta', text: d.delta } })
        break
      }
      case 'thread/compacted': didCompact(d.turnId ?? turnId); break
      case 'error': if (d.willRetry) options.stderr?.(`Codex: ${d.error?.message ?? 'error'}; retrying\n`); break
      case 'turn/completed': {
        const t = d.turn ?? {}
        if (d.turn?.id) finished.add(d.turn.id)
        rec.codexTurns = (rec.codexTurns ?? 0) + 1 // a rewind point remembers this count: rolling back to it drops the turns after
        turnId = ''
        compacting = false
        ledger()
        // Codex never completes a command the profile blocked: its row would run forever.
        for (const it of items.values()) if (it.type === 'commandExecution' && it.status === 'inProgress') { it.status = 'blocked'; toolResult(it.id, 'Blocked by the sandbox', true) }
        if (t.status === 'failed') { // a usage limit also says when it lifts (an ISO time the runner's usage-limit wait reads, retry.ts resetAt)
          const at = t.error?.codexErrorInfo === 'usageLimitExceeded' ? resetAtOf(rec.id) : undefined
          if (t.error?.codexErrorInfo === 'usageLimitExceeded' && t.error.message) options.stderr?.(`Codex: ${String(t.error.message).replace(/\s+/g, ' ').slice(0, 2000)}\n`)
          result({ subtype: 'error_during_execution', error: t.error?.codexErrorInfo === 'usageLimitExceeded' ? limitLine(t.error, at) : failure(t.error) })
        }
        else if (t.status === 'interrupted') result({ subtype: 'error_during_execution', empty: true }) // the owner's own interrupt: the runner reads it as one
        else {
          result({ subtype: 'success' })
          const done = String(d.turn?.id ?? '')
          if (done && rec.origin === 'user' && ctx.settings.get().codeSuggestPrompt) void sampleSuggestion((m, p) => live().request(m, p), tid, done).then((suggestion) => { if (suggestion && !turnId) msg({ type: 'prompt_suggestion', suggestion }) }).catch(() => undefined) // the next turn already runs: stale
        }
        break
      }
      default: // a notice outside Codex's own list (notices.ts): dropped, but named once per run so protocol drift is visible; known-but-unused ones stay silent
        if (!KNOWN_NOTICES.has(method) && !unseen.has(method)) { unseen.add(method); if (unseen.size === 1) options.stderr?.(`Codex: ignored an unknown notice: ${method}\n`) }
    }
  }

  async function boot(): Promise<void> {
    const useGlobal = config(ctx).codexGlobalSetup === true
    let srv: Wire
    let localBin: string | undefined // the binary this server runs: its install folder stays readable in the profile (profile.ts installPaths)
    if (away) {
      // Another computer: its own `codex`, its own sign-in, its own HOME. Only the folder (cwd) and the Tabs profile are ours.
      const label = machineLabel(ctx, away)
      if (!(await remoteBinPath(ctx, away, 'codex'))) throw new Error(notInstalledOn(label))
      const d = await remoteDirs(ctx, away, rec.id)
      tmp = d.tmp!; awayHome = d.home
      if (closed) return void dropRemoteTmp(ctx, away, tmp)
      srv = await startRemoteEngine(ctx, rec, { command: 'codex', args: appServerArgs(!useGlobal), cwd, env: remoteEnv(codexEnv, d), ...(options.stderr ? { onStderr: options.stderr } : {}) })
    } else {
      const ln = await launchOfAsync(ctx, rec) // the owner's CLI path, environment and arguments for Codex and this account
      const bin = ln.bin ?? deps.resolve()
      if (!bin) throw new Error(NOT_INSTALLED)
      localBin = bin
      tmp = path.join(ctx.cfg.dataRoot, 'codex-tmp', rec.id) // private to this session, deleted with it
      fs.rmSync(tmp, { recursive: true, force: true })
      fs.mkdirSync(tmp, { recursive: true, mode: 0o700 })
      srv = deps.start(bin, cwd, options.env ?? process.env, { onStderr: options.stderr, isolate: !useGlobal, args: [...codexSkillArgs(ctx.settings.get().disabledSkills ?? [], cwd), ...ln.args], env: ln.env, tmpdir: tmp, home: profileEnv(ctx, rec)?.CODEX_HOME })
      rec.pid = srv.pid
    }
    server = srv
    if (closed) { if (away && tmp) dropRemoteTmp(ctx, away, tmp); return void srv.kill() } // Stop came while it was starting: teardown ran before there was a server to kill
    void srv.exited.then((code) => { rpc?.failAll(new Error('Codex exited')); fail(new Error(`Codex exited unexpectedly (status ${code})`), true) })
    rpc = new Rpc(srv)
    rpc.onNotification = onNote
    rpc.onRequest = onRequest
    await handshake(rpc, '1', true)
    const acct = (await rpc.request<{ account: { type: string; planType?: string } | null }>('account/read', {})).account
    if (!acct) throw new Error(away ? `${SIGNED_OUT} That is ${machineLabel(ctx, away)}'s own sign-in: run it there, not here.` : SIGNED_OUT)
    // A ChatGPT plan is the owner's own subscription: attended chats only. An API key is metered and runs anywhere.
    if (acct.type === 'chatgpt' && rec.source !== 'user') throw new ConfigError(ATTENDED_ONLY)
    const listed = ((await rpc.request<{ data?: Listed[] }>('model/list', {}).catch(() => ({ data: [] }))).data ?? [])
    offered = listed
    billing = acct.type === 'chatgpt' ? 'subscription' : 'api_key'
    const bot = ctx.agents.get(rec.agentId)
    const pick = matchListedModel(listed, options.model ?? bot?.codingModel ?? bot?.model) // the start's own model, else the Bot's coding model, else its chat model
    if (pick.model) curModel = pick.model
    if (pick.wanted && !pick.fromBot) options.stderr?.(`Codex does not offer ${pick.wanted}; using its own default\n`)
    // Not "Use my global Codex setup": every MCP server the owner configured is switched off by name (the plugin-provided ones are already gone, see ISOLATE).
    // A name Codex cannot take an `enabled` override for (it is not defined in the config) is dropped and the call retried: failing to start would be worse than that one name staying.
    let off: string[] = []
    if (!useGlobal) {
      for (let cursor: string | undefined, n = 0; n < 20; n++) {
        const page = await rpc.request<{ data?: { name: string }[]; nextCursor?: string | null }>('mcpServerStatus/list', cursor ? { cursor } : {}).catch((e) => { throw new Error(`Tabs could not check which Codex tools are on, so it did not start Codex (${errMsg(e)}). Turn on "Use my global Codex setup" in Settings only if you accept them.`) })
        off.push(...(page.data ?? []).map((s) => s.name))
        if (!page.nextCursor) break
        cursor = page.nextCursor
      }
    }
    type Started = { thread: { id: string }; activePermissionProfile?: { id?: string } | null }
    const dropped = new Set<string>() // approved servers Codex refused, left out on the retry
    let browser = true // dropped for the session when the owner's own Codex config has a stdio server named `boathouse` (Codex cannot unset its command, so ours would be refused)
    const start = async (): Promise<Started> => {
      // Boathouse's own browser (browsermcp.ts): the only MCP server on (it replaces an owner's HTTP server of the same name). Read per start: a resumed or forked thread gets the current host, never a stale one.
      const bs = away ? undefined : options.mcpServers?.[BROWSER_SERVER] as { url?: string; headers?: Record<string, string> } | undefined // what the runner built for this spawn (browsermcp.ts sdkServers): the header names the env var that holds the bearer
      const bh = browser && bs?.url ? { url: bs.url, http_headers: Object.fromEntries(Object.entries(bs.headers ?? {}).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_m, n: string) => options.env?.[n] ?? '')])) } : undefined
      oursOn = !!bh
      // The owner's approved servers (code-mcp, already filled in by the runner): on for this thread, over a global one of the same name.
      const shared = away ? {} : Object.fromEntries(Object.entries((options.mcpServers ?? {}) as Record<string, { url?: string; headers?: Record<string, string>; command?: string; args?: string[]; env?: Record<string, string> }>).filter(([n, v]) => n !== BROWSER_SERVER && !dropped.has(n) && (v.url || v.command)).map(([n, v]) => [n, { ...(v.url ? { url: v.url, http_headers: v.headers ?? {} } : { command: v.command, args: v.args ?? [], env: v.env ?? {} }), enabled: true }]))
      const servers = { ...Object.fromEntries(off.filter((n) => !bh || n !== BROWSER_SERVER).map((n) => [n, { enabled: false }])), ...shared, ...(bh ? { [BROWSER_SERVER]: { ...bh, enabled: true } } : {}) }
      const tc = { ...(away ? profileConfig(ctx.cfg.dataRoot, awayHome, [], true) : profileConfig(ctx.cfg.dataRoot, undefined, isScratchDir(ctx, cwd) ? [gitDirOf(ctx, path.basename(real(cwd)))] : [], false, localBin)), ...(Object.keys(servers).length ? { mcp_servers: servers } : {}) }
      const base = { cwd, approvalPolicy: APPROVAL_POLICY, permissions: PROFILE, developerInstructions: originOf(rec) === 'user' ? OWNER_GIT_NOTE : GIT_NOTE, config: tc, ...(pick.model ? { model: pick.model } : {}) }
      // `experimentalRawEvents` (thread/start only) streams the model's own tool calls, the one place a `require_escalated` shows before its approval. A resumed thread cannot ask for it.
      // An adopted session (forkOnResume) forks: its own history stays as it is.
      return options.resume
        ? await rpc!.request<Started>(rec.forkOnResume ? 'thread/fork' : 'thread/resume', { threadId: options.resume, ...base }).catch((e) => { throw e instanceof RpcError && e.code !== -32001 && /not found|no rollout|no such|does not exist|unknown thread/i.test(e.message) && !/mcp_servers/.test(e.message) ? new Error('That Codex session no longer exists in Codex. Start a new session.') : e })
        : await rpc!.request<Started>('thread/start', { ...base, serviceName: 'boathouse', experimentalRawEvents: true })
    }
    let t: Started | undefined
    for (let n = 0; !t; n++) {
      try { t = await start() } catch (e) {
        const bad = /mcp_servers\.([\w.-]+)/.exec(errMsg(e))?.[1]
        if (bad === BROWSER_SERVER && browser && n < 5) { browser = false; continue }
        if (bad && options.mcpServers?.[bad] && bad !== BROWSER_SERVER && !dropped.has(bad) && n < 5) { dropped.add(bad); options.stderr?.(`Codex refused the MCP server "${bad}": left out of this thread\n`); continue }
        if (n >= 5 || !bad || !off.includes(bad)) throw e
        off = off.filter((x) => x !== bad)
      }
    }
    if (t.activePermissionProfile?.id !== PROFILE) throw new Error(PROFILE_REFUSED) // never fall back to a legacy sandbox mode
    tid = t.thread.id
    if (!options.resume) rec.codexTurns = 0
    else if (rec.codexDrop && !rec.forkOnResume) { // a rewind: cut the later turns out of the thread itself, not just the files
      const n = rec.codexDrop
      delete rec.codexDrop
      // Codex 0.172 removed `thread/rollback`; `thread/revert` takes the id of the first turn to drop. Read the turns, revert, and fall back to the old method only when Codex does not know the new one.
      const gone = (e: unknown): boolean => e instanceof RpcError && e.code === -32601
      const revert = async (): Promise<void> => {
        try {
          const turns = (await rpc!.request<{ thread?: { turns?: { id?: string }[] } }>('thread/read', { threadId: tid, includeTurns: true })).thread?.turns ?? []
          const before = turns[turns.length - n]?.id
          if (!before) throw new Error('Codex has fewer turns than expected')
          await rpc!.request('thread/revert', { threadId: tid, beforeTurnId: before })
        } catch (e) {
          if (!gone(e)) throw e
          await rpc!.request('thread/rollback', { threadId: tid, numTurns: n })
        }
      }
      await revert().then(() => { rec.codexTurns = Math.max(0, (rec.codexTurns ?? n) - n) }, (e) => {
        options.stderr?.(`Codex: the conversation was not rolled back: ${errMsg(e)}\n`)
        assistant({ type: 'text', text: 'The files were rewound, but the Codex conversation was not: Codex could not drop the later turns, so it still remembers them.' })
      })
    }
    msg({ type: 'system', subtype: 'init', model: pick.model ?? 'codex', cwd, tools: [], mcp_servers: [], apiKeySource: acct.type === 'apiKey' ? 'user' : 'none', permissionMode: 'default' })
    for await (const m of prompt) {
      if (closed) return
      const g = goalOf(m) // marked by the owner's goal route, never read from the words
      if (g) { await goal(g.text).catch((e) => options.stderr?.(`Codex: the goal was not set: ${errMsg(e)}\n`)); continue } // `/goal` is native here: the thread goal, not a prompt
      if (isCompact(m.message.content)) { // the runner sends it between turns (slashroute.ts isCodexCompact); "Send now" cuts the running one first
        if (turnId) { const cut = turnId; await interrupt(); for (let n = 0; turnId === cut && n < 50; n++) await new Promise((r) => setTimeout(r, 100)) }
        compacting = true
        await rpc.request('thread/compact/start', { threadId: tid }).catch((e) => { compacting = false; note(`Codex could not compact the conversation: ${errMsg(e).slice(0, 200)}`); result({ subtype: 'success', empty: true }) })
        continue
      }
      const body = toCodexInput(m.message.content)
      // Plain Enter (priority 'next') while a turn runs folds the words into it with Codex's `turn/steer`: no interrupt, delivered at once (the runner does not hold them). A steer ('now') cuts the running turn,
      // as the Claude CLI does, and its words start the next one: the runner labels the cut turn and waits for that answer. If the interrupt is not confirmed in 5 s, fall back to folding in.
      if (turnId && m.priority === 'now') {
        const cut = turnId
        await interrupt()
        for (let n = 0; turnId === cut && n < 50; n++) await new Promise((r) => setTimeout(r, 100))
      }
      // A message while a turn runs steers it (rejected: it starts the next turn instead); otherwise it starts the next turn. A uuid marks a message the runner tracks as queued: echo it once Codex has it, so the bubble clears.
      const sent = (): void => { if (m.uuid) msg({ type: 'user', isReplay: true, uuid: m.uuid, parent_tool_use_id: null, message: { role: 'user', content: typeof m.message.content === 'string' ? m.message.content : '' } }) }
      const lost = (e: unknown): void => { // a failed steer or start loses this message, not the session
        options.stderr?.(`Codex: the message was not delivered: ${errMsg(e)}\n`)
        if (!turnId && !starting) result({ subtype: 'error_during_execution', error: `Codex did not take the message: ${errMsg(e).slice(0, 200)}` }) // no turn is open to end the runner's wait: it would read running until Stop
      }
      // `sent` goes in as the reply is read: after a result that is already in the same chunk, the runner would still count the message as queued and hold `running`
      if (turnId) await rpc.request('turn/steer', { threadId: tid, input: body, expectedTurnId: turnId }, undefined, sent).catch(() => startTurn(body, sent)).catch(lost)
      else await startTurn(body, sent).catch(lost)
    }
  }

  /** `turn/start`, honouring a Stop that came while the request was in flight (the turn id is unknown then, so interrupt() could only note it). */
  async function startTurn(body: ReturnType<typeof toCodexInput>, onOk?: () => void): Promise<void> {
    starting = true; stopRequested = false
    try { open((await rpc!.request<{ turn: { id: string } }>('turn/start', turnParams(body), undefined, onOk)).turn.id) } finally { starting = false }
    if (stopRequested) { stopRequested = false; await interrupt() }
  }

  /** Codex's own thread goal (app-server `thread/goal/*`, codex 0.164). Setting it also starts the work when Codex has not; the runner is waiting for a turn to end, so a clear (which runs none) ends one itself. */
  async function goal(text: string | null): Promise<void> {
    if (!rpc || !tid) return
    if (text === null) { await rpc.request('thread/goal/clear', { threadId: tid, origin: 'user' }).catch(() => undefined); return result({ subtype: 'success', empty: true }) }
    try { await rpc.request('thread/goal/set', { threadId: tid, objective: text, status: 'active', origin: 'user' }) } catch (e) { result({ subtype: 'success', empty: true }); throw e }
    if (turnId) return
    try { open((await rpc.request<{ turn: { id: string } }>('turn/start', turnParams(toCodexInput(`Work toward this goal: ${text}`)))).turn.id) } catch { if (!turnId) result({ subtype: 'success', empty: true }) }
  }

  async function interrupt(): Promise<void> {
    if (starting && !turnId) { stopRequested = true; return }
    if (!rpc || !tid || !turnId || interrupting) return
    interrupting = true
    for (const c of asks) c.abort()
    await rpc.request('turn/interrupt', { threadId: tid, turnId }, 10_000).catch(() => { interrupting = false }) // not confirmed: a second Stop may try again
  }
  function close(): void {
    if (closed) return
    closed = true
    teardown()
    out.close()
  }

  // MCP Apps (claude-code/mcpapps.ts): the same three calls the Claude SDK query offers, answered by the app-server for this thread.
  const live = (): Rpc => { if (!rpc || !tid) throw new Error('Codex is not running a thread'); return rpc }
  async function mcpServerStatus(): Promise<{ name: string; status: string; tools: { name: string; _meta?: unknown }[] }[]> {
    const out: { name: string; status: string; tools: { name: string; _meta?: unknown }[] }[] = []
    for (let cursor: string | undefined, n = 0; n < 20; n++) {
      const page = await live().request<{ data?: { name: string; tools?: Record<string, { name?: string; _meta?: unknown }> }[]; nextCursor?: string | null }>('mcpServerStatus/list', { threadId: tid, detail: 'toolsAndAuthOnly', ...(cursor ? { cursor } : {}) })
      for (const sv of page.data ?? []) out.push({ name: sv.name, status: 'connected', tools: Object.entries(sv.tools ?? {}).map(([k, t]) => ({ name: t.name ?? k, _meta: t._meta })) })
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
    return out
  }
  const readMcpResource = (server: string, uri: string): Promise<unknown> => live().request('mcpServer/resource/read', { threadId: tid, server, uri })
  async function request(r: Record<string, unknown>): Promise<{ response?: unknown }> {
    if (r.subtype !== 'mcp_call' || typeof r.server !== 'string' || typeof r.name !== 'string') throw new Error('Codex only supports MCP tool calls here')
    return { response: await live().request('mcpServer/tool/call', { threadId: tid, server: r.server, tool: r.name, arguments: r.arguments ?? {} }) }
  }

  options.abortController?.signal.addEventListener('abort', close)
  void boot().catch((e) => fail(e))
  return { next: () => out.next(), return: async () => (close(), { value: undefined, done: true as const }), throw: async (e: unknown) => (close(), Promise.reject(e)), [Symbol.asyncIterator]() { return this }, interrupt, close, setTurnConfig, mcpServerStatus, readMcpResource, request } as unknown as Query
}
