/**
 * Headless voice QA: one reply per utterance, and per-stage latency.
 * Stubbed model, STT and TTS. No mic, no network.
 *
 *   scripts/qa-voice.sh
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_VOICE_SETTINGS } from '@boathouse/protocol'
import { createTalkState, talkReduce } from '../../../packages/desktop/src/renderer/src/lib/talk/machine.ts'
import { holdFor, QUIET_MS } from '../../../packages/desktop/src/renderer/src/lib/talk/endpoint.ts'
import { createSentenceChunker } from '../../../packages/desktop/src/renderer/src/lib/talk/chunk.ts'
import { createSpeechQueue } from '../../../packages/desktop/src/renderer/src/lib/talk/queue.ts'
import { shouldPlayTts } from '../../../packages/desktop/src/renderer/src/lib/voiceRoute.ts'
import { createSpeaker, type ExecFileFn } from '../../../packages/desktop/src/main/voice.ts'
import { openAiSpeech } from '../src/plugins/voice/speech.ts'
import { FakeClaude, makeCtx, text, toolUse } from '../src/testutil.ts'
import type { TurnRequest } from '../src/claude.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')

// Typical stage costs the pipeline cannot see (network). The code's own waits are measured, not assumed.
const STT_MS = 180
const TTFT_MS = 220
const TTS_FIRST_BYTE_MS = 140

const UTTERANCES = ['hey how are you', 'what time is it', 'sounds good']

function clientSends(utterance: string): number {
  return talkReduce(createTalkState(0), { type: 'utterance', text: utterance }).actions.filter((a) => a.type === 'send').length
}

/** Silence after speech ends, then whatever of the speculative transcript is still in flight. */
function stageMs(userText: string): { endpoint: number; stt: number; endCheck: number } {
  const endpoint = holdFor({ text: userText, maxMs: DEFAULT_VOICE_SETTINGS.vadSilenceMs })
  const headStart = Math.max(0, endpoint - QUIET_MS)
  const stt = Math.max(0, STT_MS - headStart)
  const api = read('packages/desktop/src/renderer/src/api.ts')
  const fn = api.slice(api.indexOf('export async function voiceEnding'), api.indexOf('export const voiceLocal'))
  const endCheck = /partingPrefilter\(/.test(fn) ? 0 : 40
  return { endpoint, stt, endCheck }
}

/** First speak() vs the moment the full reply exists. Sentence TTS should not wait for the tail. */
async function ttsStartMs(): Promise<{ firstSentence: number; fullReply: number }> {
  const full = 'Sure, it is three. I can check the calendar after that if you want.'
  const c = createSentenceChunker()
  let t = 0
  let first: number | null = null
  const q = createSpeechQueue({ speak: async () => { if (first === null) first = t } })
  for (const tok of full.match(/\S+\s*/g)!) {
    t += 15
    for (const s of c.push(tok)) q.enqueue(s)
  }
  const fullReply = t
  for (const s of c.flush()) q.enqueue(s)
  await q.idle()
  return { firstSentence: first ?? fullReply, fullReply }
}

async function speechRate(): Promise<{ openaiSpeed: number | null; sayWpm: number | null }> {
  let body = ''
  await openAiSpeech({
    key: () => 'k',
    fetch: async (_u, init) => {
      body = String(init?.body)
      return new Response(new Uint8Array([1]), { headers: { 'content-type': 'audio/wav' } })
    },
  }).synthesize('Hello there.', { voice: 'alloy' })
  const speed = (JSON.parse(body) as { speed?: number }).speed
  const calls: { args: string[] }[] = []
  const exec: ExecFileFn = (_file, args, cb) => {
    if (args[0] === '-v' && args[1] === '?') { queueMicrotask(() => cb(null, 'Alex en_US # Hi\n')); return { stdin: null, kill() {} } }
    calls.push({ args })
    queueMicrotask(() => cb(null, ''))
    return { stdin: { end() {} }, kill() {} }
  }
  const s = createSpeaker({ execFile: exec, getVoice: () => 'Alex', locale: 'en-US', platform: 'darwin' })
  await s.say('Hello there.')
  const i = calls[0]?.args.indexOf('-r') ?? -1
  const sayWpm = i >= 0 ? Number(calls[0]!.args[i + 1]) : null
  return { openaiSpeed: typeof speed === 'number' ? speed : null, sayWpm }
}

/** A voice turn whose model writes the answer and also calls voice_speak, then would write it again. */
async function repliesPerUtterance(): Promise<number[]> {
  const round = (req: TurnRequest) => {
    const last = JSON.stringify(req.messages.at(-1) ?? '')
    if (last.includes('tool_result')) return [text('And I will say that again.')]
    return [text('Hello there.'), toolUse(`tu-${req.messages.length}`, 'voice_speak', { text: 'Hello there.' })]
  }
  const claude = new FakeClaude(Array.from({ length: 12 }, () => round))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const id = ctx.agents.ensureMain().id
    const counts: number[] = []
    for (const [i, u] of UTTERANCES.entries()) {
      const visible = () => ctx.tx.page(id).filter((e) => e.body.kind === 'assistant_text' && !e.body.proactive && e.body.text.trim()).length
      const before = visible()
      await ctx.loop.sendPrompt({ agentId: id, messageId: `u${i}`, text: u, voice: { model: 'fast' } })
      await ctx.loop.idle(id)
      const after = visible()
      counts.push(after - before)
    }
    return counts
  } finally { cleanup() }
}

function overlayLines(): number {
  const host = read('packages/desktop/src/renderer/src/components/VoiceHost.tsx')
  // The pipeline always shows the spoken reply. The chat host adds another unless it
  // leaves hands-free turns alone (shouldPlayTts is already false for those).
  const guarded = /turn\.origin === 'handsfree'\) return/.test(host)
  const echoes = /pushLine\('assistant', said\)/.test(host) && !guarded && shouldPlayTts('handsfree', 'hey how are you', true) === false
  return 1 + (echoes ? 1 : 0)
}

const playbackMs = (words: number, wpm: number | null, speed: number | null) => ({
  local: Math.round((words / (wpm ?? 150)) * 60_000),
  openai: Math.round((words / 150) * 60_000 / (speed ?? 1)),
})

const report = {
  utterances: UTTERANCES.length,
  clientSends: UTTERANCES.map(clientSends),
  replies: await repliesPerUtterance(),
  overlayLines: overlayLines(),
  stages: stageMs('what time is it'),
  tts: await ttsStartMs(),
  rate: await speechRate(),
}
const ttfa = report.stages.endpoint + report.stages.stt + report.stages.endCheck + TTFT_MS + TTS_FIRST_BYTE_MS
const out = {
  ...report,
  ttftMs: TTFT_MS,
  ttsFirstByteMs: TTS_FIRST_BYTE_MS,
  ttfaMs: ttfa,
  playbackMs: playbackMs(24, report.rate.sayWpm, report.rate.openaiSpeed),
}
console.log(JSON.stringify(out, null, 2))

for (const [i, n] of out.replies.entries()) assert.equal(n, 1, `utterance ${i} produced ${n} replies`)
for (const n of out.clientSends) assert.equal(n, 1)
assert.equal(out.overlayLines, 1, 'hands-free reply drawn twice')
assert.ok(out.rate.openaiSpeed && out.rate.openaiSpeed >= 1 && out.rate.openaiSpeed <= 1.25, 'openai speed applied')
assert.ok(out.rate.sayWpm && out.rate.sayWpm >= 175 && out.rate.sayWpm <= 220, 'say rate applied')
assert.ok(out.tts.firstSentence < out.tts.fullReply, 'tts starts before the full reply')
