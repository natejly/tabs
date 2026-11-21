/**
 * End of a handoff ask ("draft an email…") to the first spoken audio.
 * Stubbed model. The full model is slower, and a tool call with no text
 * makes the voice wait until that call is finished before it speaks.
 */
import { DEFAULT_VOICE_SETTINGS } from '@boathouse/protocol'
import { createSentenceChunker } from '../../../packages/desktop/src/renderer/src/lib/talk/chunk.ts'
import { canSpeculate, holdFor, QUIET_MS } from '../../../packages/desktop/src/renderer/src/lib/talk/endpoint.ts'
import { runVoiceTurn } from '../src/plugins/voice/thread.ts'
import { FakeClaude, makeCtx, text, toolUse } from '../src/testutil.ts'
import type { Block, StreamHandlers, TurnRequest } from '../src/claude.ts'

const Q = 'draft an email to Sam and send it'
const STT_MS = 180
const SLOW_TTFT = 700
const FAST_TTFT = 220
const ARGS_MS = 280
const TTS_MS = 140
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const voiceTurn = (req: TurnRequest) => req.system.some((b) => 'text' in b && b.text.includes('Voice thread'))

class Timed extends FakeClaude {
  override async stream(req: TurnRequest, h: StreamHandlers) {
    const fast = /haiku|luna|8b-instruct/.test(req.model)
    await sleep(fast ? FAST_TTFT : SLOW_TTFT)
    const next = this.script[this.calls.length]
    this.calls.push(req)
    if (!next) throw new Error('script exhausted')
    const content = typeof next === 'function' ? next(req) : next
    const textBlocks = content.filter((b) => b.type === 'text')
    if (!textBlocks.length && content.some((b) => b.type === 'tool_use')) await sleep(ARGS_MS)
    for (const b of content) {
      if (b.type === 'text') {
        h.start('text')
        h.delta('text', b.text)
      }
    }
    const stop_reason = content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'
    return { id: 'msg_fake', type: 'message', role: 'assistant', model: req.model, content, stop_reason } as never
  }
}

const script = (req: TurnRequest): Block[] => {
  if (voiceTurn(req)) return [toolUse('h1', 'voice_task', { task: Q })]
  return [text('Sent.')]
}

export async function measureHandoff() {
  const claude = new Timed(Array.from({ length: 4 }, () => script))
  const { ctx, cleanup } = makeCtx(claude)
  const hold = holdFor({ text: Q, maxMs: DEFAULT_VOICE_SETTINGS.vadSilenceMs })
  const modelStart = canSpeculate(Q) ? Math.min(hold, QUIET_MS + STT_MS) : Math.max(hold, QUIET_MS + STT_MS)
  const t0 = Date.now()
  const chunker = createSentenceChunker()
  let firstChunk: number | null = null
  const note = (s: string) => { if (firstChunk === null && s.trim()) firstChunk = Date.now() - t0 }
  try {
    const agent = ctx.agents.ensureMain()
    const r = await runVoiceTurn(ctx, agent, Q, (d) => { for (const s of chunker.push(d)) note(s) })
    for (const s of chunker.flush()) note(s)
    await ctx.loop.idle(agent.id)
    const voice = claude.calls.find(voiceTurn)
    const firstAt = firstChunk ?? (Date.now() - t0)
    const firstAudio = Math.max(hold, modelStart + firstAt + TTS_MS)
    return {
      handoff: r.handoff,
      said: r.said,
      voiceModel: voice?.model ?? '',
      voiceCalls: claude.calls.filter(voiceTurn).length,
      modelStart, hold, firstAt, firstAudio,
    }
  } finally { cleanup() }
}

if (process.argv[1]?.endsWith('measure-handoff.ts')) {
  measureHandoff().then((r) => { console.log(JSON.stringify(r)); }).catch((e) => { console.error(e); process.exit(1) })
}
