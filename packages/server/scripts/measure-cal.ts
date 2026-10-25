/**
 * End of "what's on my calendar" to first audio and to the answer.
 * Stubbed model and calendar tool. Run before and after the voice-thread lookup change.
 */
import { DEFAULT_VOICE_SETTINGS } from '@boathouse/protocol'
import { createSentenceChunker } from '../../../packages/desktop/src/renderer/src/lib/talk/chunk.ts'
import { canSpeculate, holdFor, QUIET_MS } from '../../../packages/desktop/src/renderer/src/lib/talk/endpoint.ts'
import type { PluginManifest } from '../src/plugins/types.ts'
import { runVoiceTurn, voiceHistory } from '../src/plugins/voice/thread.ts'
import { makeVoice } from '../src/plugins/voice/index.ts'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../src/testutil.ts'
import type { Block, StreamHandlers, TurnRequest } from '../src/claude.ts'

const Q = "what's on my calendar"
const STT_MS = 180
const TTFT_MS = 220
const TTS_MS = 140
const WORD_MS = 15
const TOOL_MS = 180
const ANSWER = 'You have a meeting at three. Want me to open it?'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const voiceTurn = (req: TurnRequest) => req.system.some((b) => 'text' in b && b.text.includes('Voice thread'))
const hasLookup = (req: TurnRequest) => req.tools.some((t) => (t as { name?: string }).name === 'calendar_events')

let toolCalls = 0
const cal: PluginManifest = {
  id: 'cal', name: 'Cal', icon: 'x', version: '1', description: 'stub calendar', hot: [], outbound: [], defaultEnabled: false,
  tools: [{
    name: 'calendar_events', description: 'List events', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'],
    summary: () => 'events',
    async run() { toolCalls++; await sleep(TOOL_MS); return '[{"title":"Meeting","start":"15:00"}]' },
  }],
}

class Timed extends FakeClaude {
  override async stream(req: TurnRequest, h: StreamHandlers) {
    await sleep(TTFT_MS)
    const next = this.script[this.calls.length]
    this.calls.push(req)
    if (!next) throw new Error('script exhausted')
    const content = typeof next === 'function' ? next(req) : next
    for (const b of content) {
      if (b.type === 'text') {
        h.start('text')
        for (const w of b.text.split(/(\s+)/)) {
          if (!w) continue
          await sleep(WORD_MS)
          h.delta('text', w)
        }
      }
    }
    const stop_reason = content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'
    return { id: 'msg_fake', type: 'message', role: 'assistant', model: req.model, content, stop_reason } as never
  }
}

const script = (req: TurnRequest): Block[] => {
  const last = JSON.stringify(req.messages.at(-1) ?? '')
  if (voiceTurn(req)) {
    if (/Calendar data/i.test(last)) return [text(ANSWER)]
    if (hasLookup(req) && /calendar/i.test(last)) return [toolUse('c1', 'calendar_events', { from: '2026-10-24', to: '2026-10-25' })]
    if (/calendar/i.test(last)) return [text('On it.'), toolUse('h1', 'voice_task', { task: Q })]
    return [text('Hello there.')]
  }
  if (!/tool_result|Meeting/.test(last) && req.tools.some((t) => (t as { name?: string }).name === 'calendar_events'))
    return [toolUse('m1', 'calendar_events', { from: '2026-10-24', to: '2026-10-25' })]
  return [text(ANSWER)]
}

const FILLER = /^(let me check|on it|checking)\b/i

export async function measureCalendar() {
  toolCalls = 0
  const claude = new Timed(Array.from({ length: 8 }, () => script))
  const { ctx, cleanup } = makeCtx(claude, undefined, [cal, makeVoice()])
  const hold = holdFor({ text: Q, maxMs: DEFAULT_VOICE_SETTINGS.vadSilenceMs })
  const modelStart = canSpeculate(Q) ? Math.min(hold, QUIET_MS + STT_MS) : Math.max(hold, QUIET_MS + STT_MS)
  const t0 = Date.now()
  const chunker = createSentenceChunker()
  let firstChunk: number | null = null
  let answerChunk: number | null = null
  const note = (s: string) => {
    const at = Date.now() - t0
    if (firstChunk === null) firstChunk = at
    if (answerChunk === null && !FILLER.test(s)) answerChunk = at
  }
  try {
    const agent = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: ['core', 'cal', 'voice'] })
    const r = await runVoiceTurn(ctx, agent, Q, (d) => { for (const s of chunker.push(d)) note(s) })
    for (const s of chunker.flush()) note(s)
    if (r.handoff) {
      await ctx.loop.idle(agent.id)
      await waitFor(() => voiceHistory(ctx, agent.id).some((l) => /meeting/i.test(l.text)), 8000)
      const at = Date.now() - t0
      if (answerChunk === null) answerChunk = at
    }
    const firstAt = firstChunk ?? (Date.now() - t0)
    const answerAt = answerChunk ?? (Date.now() - t0)
    const firstAudio = Math.max(hold, modelStart + firstAt + TTS_MS)
    const answerAudio = Math.max(hold, modelStart + answerAt + TTS_MS)
    return {
      handoff: r.handoff,
      said: r.said,
      toolCalls,
      voiceModel: claude.calls.find(voiceTurn)?.model ?? '',
      mainCalls: claude.calls.filter((c) => !voiceTurn(c)).length,
      modelStart, hold, firstAt, answerAt, firstAudio, answerAudio,
    }
  } finally { cleanup() }
}
