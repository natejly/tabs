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
import { DEFAULT_VOICE_SETTINGS, NATURAL_WPM, OPENAI_WPM_AT_1, speechSpeed } from '@boathouse/protocol'
import { createTalkState, talkReduce } from '../../../packages/desktop/src/renderer/src/lib/talk/machine.ts'
import { firstAudioMs, holdFor, QUIET_MS } from '../../../packages/desktop/src/renderer/src/lib/talk/endpoint.ts'
import { createBargeIn } from '../../../packages/desktop/src/renderer/src/lib/talk/bargein.ts'
import { createSentenceChunker } from '../../../packages/desktop/src/renderer/src/lib/talk/chunk.ts'
import { createSpeechQueue } from '../../../packages/desktop/src/renderer/src/lib/talk/queue.ts'
import { shouldPlayTts } from '../../../packages/desktop/src/renderer/src/lib/voiceRoute.ts'
import { createSpeaker, type ExecFileFn } from '../../../packages/desktop/src/main/voice.ts'
import { openAiSpeech } from '../src/plugins/voice/speech.ts'
import { paceChunks, type PaceChunk } from '../../../packages/desktop/src/renderer/src/lib/talk/pace.ts'
import { runVoiceTurn, voiceHistory } from '../src/plugins/voice/thread.ts'
import { measureCalendar } from './measure-cal.ts'
import { measureHandoff } from './measure-handoff.ts'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../src/testutil.ts'
import type { TurnRequest } from '../src/claude.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')

// Typical stage costs the pipeline cannot see (network). The code's own waits are measured, not assumed.
const STT_MS = 180
const TTFT_MS = 220
const TTS_FIRST_BYTE_MS = 140

const UTTERANCES = ['hey how are you', 'what time is it', 'sounds good', 'draft an email to Sam and send it']
const voiceCall = (req: TurnRequest) => req.system.some((b) => 'text' in b && b.text.includes('Voice thread'))

function clientSends(utterance: string): number {
  return talkReduce(createTalkState(0), { type: 'utterance', text: utterance }).actions.filter((a) => a.type === 'send').length
}

const LONG_REPLY = 'Sure, I can help with that. The afternoon is open, so you could move the call. Want me to check the rest of the week too? There is also a note from yesterday that I have not read yet, and it might change the plan.'

/** Silence after speech ends, then whatever of the speculative transcript is still in flight. */
function stageMs(userText: string): { endpoint: number; stt: number; endCheck: number; ttfa: number } {
  const endpoint = holdFor({ text: userText, maxMs: DEFAULT_VOICE_SETTINGS.vadSilenceMs })
  const headStart = Math.max(0, endpoint - QUIET_MS)
  const stt = Math.max(0, STT_MS - headStart)
  const api = read('packages/desktop/src/renderer/src/api.ts')
  const fn = api.slice(api.indexOf('export async function voiceEnding'), api.indexOf('export const voiceLocal'))
  const endCheck = /partingPrefilter\(/.test(fn) ? 0 : 40
  const ttfa = firstAudioMs({ text: userText, maxMs: DEFAULT_VOICE_SETTINGS.vadSilenceMs, sttMs: STT_MS, ttftMs: TTFT_MS, ttsMs: TTS_FIRST_BYTE_MS }) + endCheck
  return { endpoint, stt, endCheck, ttfa }
}

/** From the first loud mic frame after the echo window until playback is cut. Frames are 64 ms, matching the call. */
function bargeStopMs(): number {
  let t = 0
  let cut = -1
  const b = createBargeIn({ duck() {}, restore() {}, cut() { cut = t } })
  b.playbackStarted()
  while (t <= 150) { t += 64; b.frame(0, 64) }
  const start = t
  while (cut < 0 && t < start + 2000) { t += 64; b.frame(0.2, 64) }
  return cut - start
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

/** Voice turns stay off the main chat. One utterance is one voice reply. Real work is one handoff. */
async function voiceThread(): Promise<{ replies: number[]; mainUser: number; handoffs: number; mainCalls: number; voiceCalls: number; summary: boolean }> {
  const round = (req: TurnRequest) => {
    if (voiceCall(req)) {
      const last = JSON.stringify(req.messages.at(-1) ?? '')
      if (/send|draft|email/i.test(last)) return [text('On it.'), toolUse('h1', 'voice_task', { task: 'Draft an email to Sam and send it' })]
      return [text('Hello there.')]
    }
    return [text('Nothing tomorrow.')]
  }
  const claude = new FakeClaude(Array.from({ length: 8 }, () => round))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const counts: number[] = []
    for (const u of UTTERANCES) {
      const r = await runVoiceTurn(ctx, agent, u, () => {})
      counts.push(r.said.trim() ? 1 : 0)
    }
    await ctx.loop.idle(agent.id)
    await waitFor(() => voiceHistory(ctx, agent.id).some((l) => l.text === 'Nothing tomorrow.'), 2000).catch(() => {})
    const page = ctx.tx.page(agent.id, undefined, 50, agent.currentSessionId)
    return {
      replies: counts,
      mainUser: page.filter((e) => e.body.kind === 'user_message').length,
      handoffs: page.filter((e) => e.body.kind === 'event_line' && e.body.text.startsWith('Task from voice:')).length,
      mainCalls: claude.calls.filter((c) => !voiceCall(c)).length,
      voiceCalls: claude.calls.filter(voiceCall).length,
      summary: voiceHistory(ctx, agent.id).some((l) => l.text === 'Nothing tomorrow.'),
    }
  } finally { cleanup() }
}

function spokenChunks(): { chunks: PaceChunk[]; firstTokenAt: number } {
  const full = 'Sure, it is three. I can check the calendar after that if you want.'
  const c = createSentenceChunker()
  let t = 0
  let firstTokenAt = 0
  const chunks: PaceChunk[] = []
  const take = (ss: string[]) => { for (const s of ss) chunks.push({ at: t, words: s.split(/\s+/).filter(Boolean).length }) }
  for (const [i, tok] of full.match(/\S+\s*/g)!.entries()) {
    t += 15
    if (i === 0) firstTokenAt = t
    take(c.push(tok))
  }
  take(c.flush())
  return { chunks, firstTokenAt }
}

function overlayLines(): number {
  const host = read('packages/desktop/src/renderer/src/components/VoiceHost.tsx')
  // The pipeline always shows the spoken reply. The chat host adds another unless it
  // leaves hands-free turns alone (shouldPlayTts is already false for those).
  const guarded = /turn\.origin === 'handsfree'\) return/.test(host)
  const echoes = /pushLine\('assistant', said\)/.test(host) && !guarded && shouldPlayTts('handsfree', 'hey how are you', true) === false
  return 1 + (echoes ? 1 : 0)
}

const spoken = spokenChunks()
const pace = {
  before: paceChunks(spoken.chunks, { wpm: 200, synthMs: TTS_FIRST_BYTE_MS, prefetch: false }),
  after: paceChunks(spoken.chunks, { wpm: NATURAL_WPM, synthMs: TTS_FIRST_BYTE_MS, prefetch: true }),
}
const fromFirstToken = (p: { firstTokenToAudio: number }) => p.firstTokenToAudio - spoken.firstTokenAt
const chatSrc = read('packages/desktop/src/renderer/src/components/Chat.tsx')
const panelInChat = /className="chat"/.test(chatSrc)
  && /<PluginPanels slot="chat"/.test(chatSrc)
  && /<VoicePanel /.test(read('packages/desktop/src/renderer/src/components/PluginSurfaces.tsx'))
  && /id: 'widget', kind: 'panel', slot: 'chat'/.test(read('packages/desktop/src/renderer/src/lib/pluginHost.ts'))
const settings = read('packages/desktop/src/renderer/src/components/VoicePanel.tsx')
const settingsPopover = /aria-label="Voice settings"/.test(settings) && /speechWpm/.test(settings)
const notAppSettings = !/settings:general/.test(read('packages/desktop/src/main/voiceOverlay.ts'))

async function replyWords(): Promise<number> {
  const claude = new FakeClaude([() => [text(LONG_REPLY)]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const r = await runVoiceTurn(ctx, agent, 'what does the afternoon look like', () => {})
    return r.said.split(/\s+/).filter(Boolean).length
  } finally { cleanup() }
}

const BEFORE_CAL = { firstAudio: 713, answerAudio: 1699 }
const BEFORE_HANDOFF = { firstAudio: 1481 }
const thread = await voiceThread()
const calendar = await measureCalendar()
const handoff = await measureHandoff()
const words = await replyWords()
const rate = await speechRate()
const tts = await ttsStartMs()
const stages = stageMs('what time is it')
const ttfa = stages.ttfa
const openaiWpm = Math.round(OPENAI_WPM_AT_1 * (rate.openaiSpeed ?? 1))
const out = {
  utterances: UTTERANCES.length,
  clientSends: UTTERANCES.map(clientSends),
  replies: thread.replies,
  mainUser: thread.mainUser,
  handoffs: thread.handoffs,
  mainCalls: thread.mainCalls,
  voiceCalls: thread.voiceCalls,
  summary: thread.summary,
  panelInChat,
  settingsPopover,
  notAppSettings,
  overlayLines: overlayLines(),
  stages,
  tts,
  rate,
  ttftMs: TTFT_MS,
  ttsFirstByteMs: TTS_FIRST_BYTE_MS,
  ttfaMs: ttfa,
  bargeStopMs: bargeStopMs(),
  replyWords: words,
  calendar: { before: BEFORE_CAL, after: { firstAudio: calendar.firstAudio, answerAudio: calendar.answerAudio, handoff: calendar.handoff, mainCalls: calendar.mainCalls, toolCalls: calendar.toolCalls, voiceModel: calendar.voiceModel } },
  handoff: { before: BEFORE_HANDOFF, after: { firstAudio: handoff.firstAudio, firstAt: handoff.firstAt, said: handoff.said, voiceModel: handoff.voiceModel, voiceCalls: handoff.voiceCalls } },
  wpm: {
    before: { say: 200, openaiSpeed: 1.1, effective: pace.before.wpm, gapMs: pace.before.gapMs,       firstTokenToAudio: fromFirstToken(pace.before) },
    after: { say: rate.sayWpm, openaiSpeed: rate.openaiSpeed, openaiWpm, effective: pace.after.wpm, gapMs: pace.after.gapMs, firstTokenToAudio: fromFirstToken(pace.after) },
  },
}
console.log(JSON.stringify(out, null, 2))

for (const [i, n] of out.replies.entries()) assert.equal(n, 1, `utterance ${i} produced ${n} replies`)
for (const n of out.clientSends) assert.equal(n, 1)
assert.equal(out.mainUser, 0, 'voice turns landed in the main chat')
assert.equal(out.handoffs, 1, 'delegation should be one main-chat request')
assert.equal(out.mainCalls, 1)
assert.equal(out.summary, true)
assert.equal(out.panelInChat, true, 'panel missing from the chat')
assert.equal(out.settingsPopover, true, 'settings button does not open live voice settings')
assert.equal(out.notAppSettings, true, 'settings opens the app Settings')
assert.equal(out.overlayLines, 1, 'hands-free reply drawn twice')
assert.equal(out.rate.sayWpm, NATURAL_WPM)
assert.ok(out.rate.openaiSpeed && Math.abs(out.rate.openaiSpeed - speechSpeed(NATURAL_WPM)) < 0.001, 'openai speed applied')
assert.ok(out.wpm.after.effective >= 150 && out.wpm.after.effective <= 170, `effective wpm ${out.wpm.after.effective}`)
assert.equal(out.wpm.after.gapMs, 0, 'gaps between chunks')
assert.ok(out.wpm.after.firstTokenToAudio < 500, `first token to audio ${out.wpm.after.firstTokenToAudio}`)
assert.ok(out.tts.firstSentence < out.tts.fullReply, 'tts starts before the full reply')
assert.ok(out.bargeStopMs < 200 && out.bargeStopMs > 64, `barge-in stop ${out.bargeStopMs}`)
assert.ok(out.ttfaMs < 700, `end of speech to first audio ${out.ttfaMs}`)
assert.ok(out.replyWords <= 40 && out.replyWords >= 8, `spoken reply ${out.replyWords} words`)
assert.equal(calendar.handoff, false, 'calendar lookup was handed to the main chat')
assert.equal(calendar.mainCalls, 0, 'calendar lookup ran the main chat')
assert.equal(calendar.toolCalls, 1, 'calendar lookup did not call the tool')
assert.ok(calendar.firstAudio < BEFORE_CAL.firstAudio, `first audio ${calendar.firstAudio} not under ${BEFORE_CAL.firstAudio}`)
assert.ok(calendar.answerAudio < BEFORE_CAL.answerAudio, `answer audio ${calendar.answerAudio} not under ${BEFORE_CAL.answerAudio}`)
assert.ok(calendar.firstAudio < calendar.answerAudio, 'answer arrived before the filler')
assert.equal(handoff.handoff, true, 'handoff ask was not posted')
assert.equal(handoff.voiceCalls, 1)
assert.ok(handoff.firstAudio < BEFORE_HANDOFF.firstAudio, `handoff first audio ${handoff.firstAudio} not under ${BEFORE_HANDOFF.firstAudio}`)
