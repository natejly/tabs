import type { Agent, AgentStatus, AuthorizedBy, Effort, ImageInput, Initiator, SendPromptRequest, SendPromptResponse, ToolStatus } from '@grokbot/protocol'
import type { BetaMessage, Block, Msg, StreamHandlers } from './claude.js'
import { describeApiError } from './claude.js'
import type { Ctx } from './ctx.js'
import { kvGet, kvSet } from './db.js'
import { contextLine, systemBlocks } from './prompt.js'
import { toolParams, toolSet } from './tools/index.js'
import type { Target, ToolDef } from './tools/types.js'
import { HttpError, cap, errMsg } from './util.js'

const MAX_ROUNDS = 40
const FLUSH_MS = 100 // ~10 Hz streaming upserts
const ENTRY_OUTPUT_MAX = 20_000

type ToolUse = Extract<Block, { type: 'tool_use' }>
type ToolResult = { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }
type Content = Exclude<Msg['content'], string>

interface Queued {
  messageId: string
  text: string
  images?: ImageInput[]
  initiator: Initiator
}
class Run {
  abort = new AbortController()
  queue: Queued[] = []
  done: Promise<void> = Promise.resolve()
}

export interface ConversationOpts {
  t: Target
  signal: AbortSignal
  /** Subagent child: reduced toolset, no subagents. */
  child?: boolean
  effort?: Effort
  /** No assistant_text/thinking entries and no agent status changes (subagents). */
  quiet?: boolean
}

/** Per-block streaming of text/thinking into throttled transcript upserts. */
class BlockStreams implements StreamHandlers {
  private blocks: { kind: 'text' | 'thinking'; buf: string; entryId?: string; last: number; timer?: NodeJS.Timeout }[] = []
  constructor(private ctx: Ctx, private t: Target, private quiet: boolean) {}

  start(kind: 'text' | 'thinking'): void {
    this.blocks.push({ kind, buf: '', last: 0 })
  }
  delta(kind: 'text' | 'thinking', text: string): void {
    const b = this.blocks.at(-1)
    if (this.quiet || !b || b.kind !== kind) return
    b.buf += text
    if (!b.entryId) {
      if (b.buf.trim()) {
        b.entryId = this.ctx.tx.add(this.t.tAgentId, this.t.tSessionId, this.body(b, true), this.t.author).entryId
        b.last = Date.now()
      }
      return
    }
    const wait = FLUSH_MS - (Date.now() - b.last)
    if (wait <= 0) this.flush(b, true)
    else if (!b.timer) b.timer = setTimeout(() => this.flush(b, true), wait)
  }
  /** Stop streaming flags (error/abort path). */
  close(): void {
    for (const b of this.blocks) this.flush(b, false)
  }
  /** Replace streamed text with the authoritative final blocks; creates entries a non-streaming client never opened. */
  finish(content: Block[]): void {
    content.filter((b) => b.type === 'text' || b.type === 'thinking').forEach((fb, i) => {
      const b = (this.blocks[i] ??= { kind: fb.type as 'text' | 'thinking', buf: '', last: 0 })
      b.buf = fb.type === 'text' ? fb.text : fb.type === 'thinking' ? fb.thinking : ''
      if (this.quiet) return
      if (b.entryId) this.flush(b, false)
      else if (b.buf.trim()) b.entryId = this.ctx.tx.add(this.t.tAgentId, this.t.tSessionId, this.body(b, false), this.t.author).entryId
    })
  }
  private flush(b: (typeof this.blocks)[number], streaming: boolean): void {
    clearTimeout(b.timer)
    b.timer = undefined
    b.last = Date.now()
    if (b.entryId) this.ctx.tx.update(b.entryId, this.body(b, streaming))
  }
  private body(b: (typeof this.blocks)[number], streaming: boolean) {
    return b.kind === 'text'
      ? ({ kind: 'assistant_text', text: b.buf, streaming } as const)
      : ({ kind: 'thinking', summary: b.buf, streaming } as const)
  }
}

export class Loop {
  private runs = new Map<string, Run>()
  constructor(private ctx: Ctx) {}

  /** Start a turn, or queue the message behind the active run. Idempotent per messageId. */
  async sendPrompt(req: SendPromptRequest & { initiator?: Initiator }): Promise<SendPromptResponse> {
    const { ctx } = this
    const agent = ctx.agents.get(req.agentId)
    if (!agent) throw new HttpError(404, 'No such agent')
    if (ctx.tx.get(req.messageId)) return { dispatched: true, mode: 'queued' }
    // A just-interrupted run is still unwinding its tool results; let it finish before reusing the session.
    for (let r = this.runs.get(agent.id); r?.abort.signal.aborted; r = this.runs.get(agent.id)) await r.done

    const q: Queued = { messageId: req.messageId, text: req.text, images: req.images?.length ? req.images : undefined, initiator: req.initiator ?? 'user' }
    ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'user_message', text: q.text, ...(q.images ? { images: q.images } : {}), initiator: q.initiator }, undefined, q.messageId)
    const active = this.runs.get(agent.id)
    if (active) {
      active.queue.push(q)
      return { dispatched: true, mode: 'queued' }
    }
    const run = new Run()
    run.queue.push(q)
    this.runs.set(agent.id, run)
    run.done = this.drain(agent.id, run)
    return { dispatched: true, mode: 'started' }
  }

  /** Abort the stream and running tools, drop queued messages. */
  interrupt(agentId: string): boolean {
    const run = this.runs.get(agentId)
    if (!run) return false
    run.queue.length = 0
    run.abort.abort()
    return true
  }

  /** Resolves when the agent has no active run (tests). */
  async idle(agentId: string): Promise<void> {
    while (this.runs.has(agentId)) await this.runs.get(agentId)?.done
  }

  private async drain(agentId: string, run: Run): Promise<void> {
    try {
      for (let m = run.queue.shift(); m; m = run.abort.signal.aborted ? undefined : run.queue.shift()) {
        const agent = this.ctx.agents.get(agentId)
        if (!agent) break
        if (agent.kind === 'room') await this.roomTurn(agent, m, run)
        else await this.safeTurn({ agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, m, run)
      }
    } finally {
      if (this.runs.get(agentId) === run) this.runs.delete(agentId)
      this.ctx.agents.setStatus(agentId, 'idle')
    }
  }

  /** Each member of a room takes one turn in order, seeing what others said since its last turn. */
  private async roomTurn(room: Agent, m: Queued, run: Run): Promise<void> {
    const { ctx } = this
    for (const id of room.memberAgentIds) {
      const member = ctx.agents.get(id)
      if (run.abort.signal.aborted) return
      if (!member || member.kind !== 'bot') continue
      const t: Target = { agent: member, tAgentId: room.id, tSessionId: room.currentSessionId, mSessionId: `${room.currentSessionId}:${member.id}`, author: member.id }
      const key = `room-cursor:${t.mSessionId}`
      const fresh = ctx.tx.after(room.id, Number(kvGet(ctx.db, key) ?? 0))
      kvSet(ctx.db, key, String(fresh.at(-1)?.seq ?? 0))
      const lines = fresh.flatMap((e) => {
        if (e.authorAgentId === member.id) return []
        if (e.body.kind === 'user_message') return [`[Owner]: ${e.body.text}`]
        if (e.body.kind === 'assistant_text') return [`[${ctx.agents.get(e.authorAgentId ?? '')?.name ?? 'Bot'}]: ${e.body.text}`]
        return []
      })
      const text = `You are in the group chat "${room.name}". New messages since your last turn:\n\n${lines.join('\n')}\n\nReply to the group as ${member.name}. Keep it brief; other members take their turn after you.`
      await this.safeTurn(t, { text, images: m.images }, run)
      ctx.agents.setStatus(member.id, 'idle')
    }
  }

  private async safeTurn(t: Target, m: { text: string; images?: ImageInput[] }, run: Run): Promise<void> {
    const { ctx } = this
    try {
      ctx.msgs.repair(t.mSessionId)
      const content: Content = [
        { type: 'text', text: contextLine(ctx.settings.get().timezone) },
        ...(m.images ?? []).map((i) => ({
          type: 'image' as const,
          source: { type: 'base64' as const, media_type: i.mediaType as 'image/png', data: i.dataBase64 },
        })),
        { type: 'text', text: m.text },
      ]
      ctx.msgs.append(t.mSessionId, { role: 'user', content })
      await this.runConversation({ t, signal: run.abort.signal })
    } catch (e) {
      if (run.abort.signal.aborted) return
      const err = describeApiError(e)
      ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'error', message: err.message, ...(err.code ? { code: err.code } : {}) }, t.author)
    }
  }

  /**
   * The manual tool loop over an existing session whose last message is a user message.
   * Returns the final assistant text. Throws on API errors (callers turn that into an error entry).
   */
  async runConversation(o: ConversationOpts): Promise<string> {
    const { ctx } = this
    const { t, signal } = o
    const quiet = o.quiet ?? false
    const defs = toolSet(o.child)
    const tools = toolParams(defs)
    const system = systemBlocks(t.agent)
    const status = (s: AgentStatus) => {
      if (quiet) return
      ctx.agents.setStatus(t.agent.id, s)
      ctx.agents.setStatus(t.tAgentId, s)
    }
    let finalText = ''

    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (signal.aborted) return finalText
      status('thinking')
      const settings = ctx.settings.get()
      const streams = new BlockStreams(ctx, t, quiet)
      let msg: BetaMessage
      try {
        msg = await ctx.claude.stream(
          { model: t.agent.model || settings.model, system, messages: ctx.msgs.load(t.mSessionId), tools, effort: o.effort ?? settings.effort, signal },
          streams,
        )
      } catch (e) {
        streams.close()
        if (signal.aborted) return finalText
        throw e
      }
      streams.finish(msg.content)
      finalText = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
      const uses = msg.content.filter((b): b is ToolUse => b.type === 'tool_use')

      if (msg.stop_reason === 'refusal' || msg.stop_reason === 'max_tokens') {
        // A cut-off tool_use can't be answered, so only keep the turn when it has none.
        if (!uses.length) ctx.msgs.append(t.mSessionId, { role: 'assistant', content: msg.content })
        const [message, code] =
          msg.stop_reason === 'refusal'
            ? ['The model declined to continue with this request', 'refusal']
            : ['The response was cut off because it reached the maximum length', 'max_tokens']
        if (quiet) throw new Error(message)
        ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'error', message, code }, t.author)
        return finalText
      }

      ctx.msgs.append(t.mSessionId, { role: 'assistant', content: msg.content })
      this.serverToolEntries(t, msg.content)
      if (msg.stop_reason === 'pause_turn') continue
      if (!uses.length) return finalText

      const results = await Promise.all(uses.map((u) => this.runTool(o, defs, u, status)))
      ctx.msgs.append(t.mSessionId, { role: 'user', content: results })
    }
    throw new Error(`Stopped after ${MAX_ROUNDS} tool rounds`)
  }

  private async runTool(o: ConversationOpts, defs: ToolDef[], u: ToolUse, status: (s: AgentStatus) => void): Promise<ToolResult> {
    const { ctx } = this
    const { t, signal } = o
    const def = defs.find((d) => d.name === u.name)
    const input = (u.input && typeof u.input === 'object' ? u.input : {}) as Record<string, unknown>
    const entry = ctx.tx.add(
      t.tAgentId, t.tSessionId,
      { kind: 'tool_call', toolUseId: u.id, name: u.name, ...(def?.surface ? { surface: def.surface } : {}), input, status: 'running', startedAt: Date.now() },
      t.author,
    )
    let closed = false
    const finish = (s: ToolStatus, output: string, isError: boolean): ToolResult => {
      closed = true
      ctx.tx.update(entry.entryId, { status: s, output: cap(output, ENTRY_OUTPUT_MAX), outputTail: undefined, endedAt: Date.now() })
      return { type: 'tool_result', tool_use_id: u.id, content: output || '(empty)', ...(isError ? { is_error: true } : {}) }
    }
    if (!def) return finish('error', `Unknown tool "${u.name}"`, true)

    try {
      let authorizedBy: AuthorizedBy = 'standing'
      if (def.surface) {
        const g = await ctx.approvals.gate({
          t, surface: def.surface, toolName: u.name, toolUseId: u.id, toolEntryId: entry.entryId, input,
          summary: def.summary(input), detail: def.detail?.(input) ?? JSON.stringify(input, null, 2), signal,
        })
        if (!g.ok) return finish(signal.aborted ? 'cancelled' : 'denied', g.reason, true)
        authorizedBy = g.authorizedBy
      }
      if (signal.aborted) return finish('cancelled', 'Cancelled', true)
      status('working')
      let lastTail = 0
      const out = await def.run(input, {
        ctx, t, signal, authorizedBy, toolUseId: u.id, isChild: !!o.child,
        tail(s) {
          if (closed || Date.now() - lastTail < 200) return
          lastTail = Date.now()
          ctx.tx.update(entry.entryId, { outputTail: s })
        },
      })
      return finish('done', cap(out), false)
    } catch (e) {
      return signal.aborted ? finish('cancelled', 'Cancelled', true) : finish('error', errMsg(e), true)
    }
  }

  /** Web search/fetch run on Anthropic's side; surface them as tool_call cards. */
  private serverToolEntries(t: Target, content: Block[]): void {
    for (const b of content) {
      if (b.type !== 'server_tool_use') continue
      const res = content.find((r) => 'tool_use_id' in r && r.tool_use_id === b.id) as { content?: unknown } | undefined
      const rc = res?.content as { type?: string; error_code?: string; url?: string } | { title?: string; url?: string }[] | undefined
      const failed = !Array.isArray(rc) && !!rc?.type?.endsWith('_error')
      const output = Array.isArray(rc)
        ? rc.map((r) => `${r.title ?? ''} ${r.url ?? ''}`.trim()).join('\n') || 'No results'
        : failed ? `Error: ${rc?.error_code}` : rc?.url ?? ''
      const now = Date.now()
      this.ctx.tx.add(
        t.tAgentId, t.tSessionId,
        { kind: 'tool_call', toolUseId: b.id, name: b.name, input: b.input, status: failed ? 'error' : 'done', output: cap(output, ENTRY_OUTPUT_MAX), startedAt: now, endedAt: now },
        t.author,
      )
    }
  }
}
