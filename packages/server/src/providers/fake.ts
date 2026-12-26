import fs from 'node:fs'
import { NeedsUnattendedModel, type BetaMessage, type ClaudeClient, type Msg } from '../claude.js'

const lastUserText = (ms: Msg[]): string => {
  const m = [...ms].reverse().find((x) => x.role === 'user')
  if (!m) return ''
  const raw = typeof m.content === 'string' ? m.content : (m.content as any[]).map((b) => (b.type === 'text' ? b.text : '')).join(' ')
  return raw.replace(/<parallel>[\s\S]*?<\/parallel>/g, '') // a side turn's note quotes the other requests: they must not match a script entry or echo
}

type FlowRound = { /** Wait first, streaming nothing (a tool running, a model call opening). */ pauseMs?: number; /** A thinking block streamed over `ms`. */ think?: { text: string; ms: number }; /** A text block streamed over `ms` in ~100ms chunks. */ say?: { text: string; ms: number }; /** Ends the round with this tool call (omit to end the turn). */ tool?: string; input?: Record<string, unknown> }
type ScriptEntry = { match: string; tool: string; input: Record<string, unknown>; /** Test only: wait this long after the tool result (or before a plain `reply`) before replying, so a turn stays busy. */ holdMs?: number; /** Test only: the matched call throws this message, so a real `error` entry lands through the loop. */ failWith?: string; /** Test only: the matched call answers with this plain text instead of calling the tool. */ reply?: string; /** Test only: with `steps`, the text said after the last step (default Done.). */ final?: string; /** Test only: scripted model rounds that stream thinking, text and a tool call in order (round i = assistant messages since the prompt), to exercise the typing indicator. Replaces `tool`/`input`. */ flow?: FlowRound[]; /** Test only: a run of tool rounds. Round i (counting tool results since the prompt) waits `holdMs`, then calls `tool`; past the last it says Done. Replaces `tool`/`input`. */ steps?: { tool: string; input: Record<string, unknown>; holdMs?: number }[] }
/** BOATHOUSE_FAKE_SCRIPT: JSON file `{ "<id>": { match, tool, input } }` (or an array of such entries); read on every call so a harness can rewrite it. */
function loadScript(): [string, ScriptEntry][] {
  const f = process.env.BOATHOUSE_FAKE_SCRIPT
  if (!f) return []
  const j = JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, ScriptEntry> | ScriptEntry[]
  return Object.entries(j)
}
const hasToolResult = (ms: Msg[]): boolean => {
  const m = [...ms].reverse().find((x) => x.role === 'user')
  return !!m && Array.isArray(m.content) && (m.content as any[]).some((b) => b.type === 'tool_result')
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const hold = (ms: number, signal?: AbortSignal) => new Promise<void>((r) => { if (signal?.aborted) return r(); const t = setTimeout(r, ms); signal?.addEventListener('abort', () => { clearTimeout(t); r() }, { once: true }) })
const msg = (req: { model: string }, content: unknown[], stop_reason: string, out: number) =>
  ({
    id: 'msg_fake', type: 'message', role: 'assistant', model: req.model, stop_reason, content,
    usage: { input_tokens: 10, output_tokens: out, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  }) as unknown as BetaMessage

/** Offline stand-in for the model (BOATHOUSE_FAKE_PROVIDER=1, used by the e2e harness): echoes the last user text in a few streamed chunks. */
export function createFakeClaude(): ClaudeClient {
  // Stands in for the Claude plan client's gate: claude-cli models run owner chats only, like the real one (claude-plan/client.ts).
  const runs = (model: string, source: string) => !(model.startsWith('claude-cli:') && !['user', 'task', 'triage'].includes(source))
  return {
    runsUnattended: runs,
    async stream(req, h) {
      if (!runs(req.model, req.source ?? 'user')) throw new NeedsUnattendedModel("Your Claude plan only runs chats you're in.")
      // The loop's one "check your work" note: a word of its own, so a scripted reply is not said twice.
      const last = req.messages.at(-1)
      if (last?.role === 'user' && JSON.stringify(last.content).includes('have not checked it since')) { h.start('text'); h.delta('text', 'Checked.'); return msg(req, [{ type: 'text', text: 'Checked.', citations: null }], 'end_turn', 1) }
      const script = loadScript()
      if (script.length) {
        // A scripted run of rounds: the prompt is the last user message that is not a tool result.
        const prompt = [...req.messages].reverse().findIndex((m) => m.role === 'user' && !(Array.isArray(m.content) && (m.content as any[]).some((b) => b.type === 'tool_result')))
        const asked = prompt < 0 ? '' : lastUserText([req.messages[req.messages.length - 1 - prompt]!]).toLowerCase()
        const flow = script.find(([, e]) => e.flow && e.match && asked.includes(e.match.toLowerCase()))
        if (flow && prompt >= 0) {
          const [key, e] = flow
          const rounds = req.messages.slice(req.messages.length - prompt).filter((m) => m.role === 'assistant').length
          const r = e.flow![rounds] ?? { say: { text: 'Done.', ms: 0 } }
          if (r.pauseMs) await hold(r.pauseMs, req.signal)
          const content: unknown[] = []
          const stream = async (kind: 'thinking' | 'text', text: string, ms: number) => {
            h.start(kind)
            const words = text.split(' '), gap = ms / Math.max(1, words.length)
            for (const [i, w] of words.entries()) { h.delta(kind, i ? ` ${w}` : w); if (gap) await hold(gap, req.signal) }
          }
          if (r.think) { await stream('thinking', r.think.text, r.think.ms); content.push({ type: 'thinking', thinking: r.think.text, signature: 'fake' }) }
          if (r.say) { await stream('text', r.say.text, r.say.ms); content.push({ type: 'text', text: r.say.text, citations: null }) }
          if (!r.tool) return msg(req, content, 'end_turn', 1)
          const id = `toolu_fake_${key.replace(/\W/g, '').slice(0, 20)}_${rounds}_${req.messages.length}`
          h.tool?.(r.tool)
          content.push({ type: 'tool_use', id, name: r.tool, input: r.input ?? {} })
          return msg(req, content, 'tool_use', 50)
        }
        const run = script.find(([, e]) => e.steps && e.match && asked.includes(e.match.toLowerCase()))
        if (run && prompt >= 0) {
          const [key, e] = run
          const rounds = req.messages.slice(req.messages.length - prompt).filter((m) => m.role === 'assistant').length
          const step = e.steps![rounds]
          if (step?.holdMs) await hold(step.holdMs, req.signal)
          if (!step) { const t = e.final ?? 'Done.'; h.start('text'); h.delta('text', t); return msg(req, [{ type: 'text', text: t, citations: null }], 'end_turn', 1) }
          // Test only: "$snapshotId" in a step's input becomes the snapshotId the previous tool result printed (read_page/find), so a script can click and type.
          const prev = [...req.messages].reverse().find((m) => m.role === 'user' && Array.isArray(m.content) && (m.content as any[]).some((b) => b.type === 'tool_result'))
          const snap = /snapshotId: (s[a-z0-9]+)/.exec(JSON.stringify(prev?.content ?? ''))?.[1] ?? ''
          const input = JSON.parse(JSON.stringify(step.input).replaceAll('$snapshotId', snap)) as Record<string, unknown>
          return msg(req, [{ type: 'tool_use', id: `toolu_fake_${key.replace(/\W/g, '').slice(0, 20)}_${rounds}_${req.messages.length}`, name: step.tool, input }], 'tool_use', 50)
        }
        if (hasToolResult(req.messages)) {
          const said = [...req.messages].reverse().map((m) => (m.role === 'user' ? lastUserText([m]) : '')).find((t) => t.trim())?.toLowerCase() ?? '' // the prompt behind the tool result
          const ms = script.find(([, e]) => e.match && said.includes(e.match.toLowerCase()))?.[1].holdMs
          if (ms) await hold(ms, req.signal)
          h.start('text'); h.delta('text', 'Done.')
          return msg(req, [{ type: 'text', text: 'Done.', citations: null }], 'end_turn', 1)
        }
        const said = lastUserText(req.messages).toLowerCase()
        const hit = script.find(([, e]) => e.match && said.includes(e.match.toLowerCase()))
        if (hit) {
          const [key, e] = hit
          if (e.failWith) throw new Error(e.failWith)
          if (e.reply) { if (e.holdMs) await hold(e.holdMs, req.signal); h.start('text'); h.delta('text', e.reply); return msg(req, [{ type: 'text', text: e.reply, citations: null }], 'end_turn', 1) }
          const id = `toolu_fake_${key.replace(/\W/g, '').slice(0, 24)}_${req.messages.length}`
          if (req.streamTools?.includes(e.tool)) {
            const j = JSON.stringify(e.input), step = Math.ceil(j.length / 4)
            for (let i = 0; i < j.length; i += step) { h.toolInput?.(id, e.tool, j.slice(i, i + step)); await sleep(30) }
          }
          return msg(req, [{ type: 'tool_use', id, name: e.tool, input: e.input }], 'tool_use', 50)
        }
      }
      const words = `Mock reply: ${lastUserText(req.messages).trim().slice(0, 1000)}`.split(' ')
      h.start('text')
      for (const w of words) {
        h.delta('text', w + ' ')
        await new Promise((r) => setTimeout(r, 30))
      }
      return {
        id: 'msg_fake', type: 'message', role: 'assistant', model: req.model, stop_reason: 'end_turn',
        content: [{ type: 'text', text: words.join(' ') + ' ', citations: null }],
        usage: { input_tokens: 10, output_tokens: words.length, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      } as unknown as BetaMessage
    },
    // The review guide's narrative (plugins/claude-code/reviewguide.ts): a fixed answer that reads its own input, so a spec can see what was sent.
    review: async (req) => {
      // Auto mode's classifier: allows only an unattended call whose input carries the e2e marker, so no other spec's card changes.
      if (req.source === 'auto-mode' && req.user.includes('"unattended"') && req.user.includes('e2e-auto-ok')) return { verdict: 'allow', reason: 'read_only', confidence: 0.97 }
      if (req.source !== 'code-review-guide') return { verdict: 'allow', reason: 'fake provider' }
      const paths = [...req.user.matchAll(/^Files: (.*)$/gm)].flatMap((m) => [...m[1]!.matchAll(/(?:^|; )[A-Z?] (\S+) \+\d+ -\d+/g)].map((x) => x[1]!))
      return { summary: `Fake guide for ${paths.length} files. The agent's claims were ${/<agent_claims>/.test(req.user) ? 'labelled as claims' : 'missing'}.`, order: paths.slice(0, 3), checks: ['Fake check: run the tests.'] }
    },
  }
}

/** Long, deterministic model lists for the e2e harness (overflow coverage); only used when BOATHOUSE_FAKE_PROVIDER=1. */
export function fakeModels(p: string): { id: string; label: string; hint?: string }[] {
  const real = p === 'anthropic' ? [{ id: 'anthropic:claude-opus-5-5', label: 'Claude Opus 5.5' }, { id: 'anthropic:claude-sonnet-5-5', label: 'Claude Sonnet 5.5' }, { id: 'anthropic:claude-haiku-5-5', label: 'Claude Haiku 5.5' }] : []
  return [...real, ...Array.from({ length: 30 }, (_, i) => ({ id: `${p}:fake-model-${String(i + 1).padStart(2, '0')}`, label: `${p} fake model ${i + 1}, with a rather long descriptive name`, hint: i % 3 ? 'long context' : undefined }))]
}
