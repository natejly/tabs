/**
 * Voice latency bench against the REAL providers (spends the owner's keys, ~40 calls). Throwaway data root, real code paths.
 *
 *   pnpm --filter @boathouse/server exec tsx scripts/voice-bench.ts [runs=5]
 *
 * Keys: OPENAI_API_KEY and CLAUDE_KEY / ANTHROPIC_API_KEY from env, else from <repo parent>/.env.
 * Writes docs/voice-latency.md. `[runs] after` writes/replaces the "After" section instead of "Baseline"; everything else is kept.
 */
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_VOICE_SETTINGS } from '@boathouse/protocol'
import { canSpeculate, firstAudioMs, holdFor, MIN_HOLD_MS, QUIET_MS } from '../../desktop/src/renderer/src/lib/talk/endpoint.ts'
import { createSentenceChunker } from '../../desktop/src/renderer/src/lib/talk/chunk.ts'
import { createRouter } from '../src/providers/router.ts'
import { tierModel } from '../src/providers/models.ts'
import { resolveKey } from '../src/providers/keys.ts'
import { bridge } from '../src/plugins/voice/live.ts'
import { openAiSpeech } from '../src/plugins/voice/speech.ts'
import { openAiFor } from '../src/plugins/voice/transcriber.ts'
import { clearPreface, clearVoiceThread, prewarmVoice, runVoiceTurn } from '../src/plugins/voice/thread.ts'
import { makeCtx } from '../src/testutil.ts'
import type { ClaudeClient } from '../src/claude.ts'
import type { Ctx } from '../src/ctx.ts'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const N = Number(process.argv[2]) || 5
const LABEL = process.argv[3] === 'after' ? 'After' : 'Baseline'

// Keys: env first; the .env file only fills what is missing.
const envFile = (() => { for (let d = repo; d !== path.dirname(d); d = path.dirname(d)) if (fs.existsSync(path.join(d, '.env'))) return path.join(d, '.env'); return '' })()
if (envFile) for (const l of fs.readFileSync(envFile, 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim())
  if (m && m[2] && !process.env[m[1]!]) process.env[m[1]!] = m[2].replace(/^["']|["']$/g, '')
}
process.env.CLAUDE_KEY ||= process.env.ANTHROPIC_API_KEY
const missing = ['OPENAI_API_KEY', 'CLAUDE_KEY'].filter((k) => !process.env[k])

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const now = () => performance.now()
const sorted = (a: number[]) => [...a].sort((x, y) => x - y)
const med = (a: number[]) => { const s = sorted(a); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : NaN }
const p90 = (a: number[]) => { const s = sorted(a); return s.length ? s[Math.min(s.length - 1, Math.ceil(0.9 * s.length) - 1)]! : NaN } // ponytail: nearest-rank; with N=5 this is the max
const f = (n: number) => (Number.isNaN(n) ? 'n/a' : String(Math.round(n)))

interface Row { stage: string; med: number; p90: number; n: number; note?: string }
const rows: Row[] = []
const notes: string[] = []
const row = (stage: string, xs: number[], note?: string) => { rows.push({ stage, med: med(xs), p90: p90(xs), n: xs.length, note }); return med(xs) }

// ---- ctx with the real provider clients ----
let ctx!: Ctx
let router: ClaudeClient
let forceEffort: 'low' | 'medium' | 'high' | undefined // the old behaviour was the settings effort (medium)
const usage: Record<string, unknown>[] = []
const reqs: { model: string; effort?: unknown; sysChars: number; tools: number }[] = []
const claude: ClaudeClient = {
  async stream(req0, h) {
    const req = forceEffort ? { ...req0, effort: forceEffort } : req0
    reqs.push({ model: req.model, effort: req.effort, sysChars: JSON.stringify(req.system).length, tools: req.tools?.length ?? 0 })
    const m = await router.stream(req, h)
    usage.push((m as unknown as { usage?: Record<string, unknown> }).usage ?? {})
    return m
  },
  review: (r) => router.review(r),
  prewarm: (r) => router.prewarm!(r),
}
const made = makeCtx(claude)
ctx = made.ctx
router = createRouter((p) => resolveKey(ctx, p)?.key)
ctx.loop.sendPrompt = (async () => '') as typeof ctx.loop.sendPrompt // a handoff must not start a real main-chat turn
const agent = ctx.agents.ensureMain()
const okey = () => process.env.OPENAI_API_KEY
const doFetch: typeof fetch = (u, i) => globalThis.fetch(u, i)
const speech = openAiSpeech({ key: okey, fetch: doFetch })

// ---- a. model ----
const UTTERANCES = ['what time is it in Tokyo', 'tell me a fun fact about otters', 'how are you doing today']
const cleanId = (s: string) => s
async function benchModel(tag = '') {
  usage.length = 0; reqs.length = 0
  const pre: number[] = [], ttft: number[] = [], chunk: number[] = [], total: number[] = [], toChunk: number[] = []
  const models = new Set<string>(), errs: string[] = []
  for (const u of UTTERANCES) for (let i = 0; i < N; i++) {
    clearVoiceThread(ctx, agent.id)
    const ch = createSentenceChunker({ clean: cleanId })
    const t0 = now()
    let first = -1
    try {
      const r = await runVoiceTurn(ctx, agent, u, (d) => { if (first < 0 && ch.push(d).length) first = now() - t0 }, undefined, false)
      if (first < 0 && ch.flush().length) first = now() - t0
      if (!r.ms) continue
      pre.push(r.ms.preface); if (r.ms.ttft !== undefined) ttft.push(r.ms.ttft); total.push(r.ms.total)
      if (first >= 0) { chunk.push(first - r.ms.preface); toChunk.push(first) }
      if (r.model) models.add(r.model)
    } catch (e) { errs.push(e instanceof Error ? e.message : String(e)) }
  }
  row('server preface (snapshot+system)' + tag, pre)
  row('model TTFT (request to first text delta)' + tag, ttft)
  row('first sentence chunk ready (from model request start)' + tag, chunk, 'from request start; chunker = desktop createSentenceChunker')
  row('turn start to first chunk (preface + chunk)' + tag, toChunk)
  row('model total (runVoiceTurn)' + tag, total)
  const eff = [...new Set(reqs.map((r) => String(r.effort)))].join(',')
  notes.push(`${tag ? `${tag.trim()} ` : ''}Model: ${[...models].join(', ') || 'none'}; effort sent: ${eff}; settings model ${ctx.settings.get().model}; system prompt ~${Math.round(med(reqs.map((r) => r.sysChars)))} chars, ${reqs[0]?.tools ?? 0} tools.`)
  const cr = usage.map((u) => Number(u.cache_read_input_tokens ?? 0)), cc = usage.map((u) => Number(u.cache_creation_input_tokens ?? 0)), it = usage.map((u) => Number(u.input_tokens ?? 0))
  notes.push(`Prompt cache over ${usage.length} model calls (reused voice turns, fresh thread each): cache_read median ${f(med(cr))} tokens, cache_creation median ${f(med(cc))}, uncached input median ${f(med(it))}; calls with zero cache read: ${cr.filter((x) => !x).length}.`)
  if (errs.length) notes.push(`Model errors (${errs.length}): ${[...new Set(errs)].slice(0, 3).join(' | ')}`)
  return { chunkMed: med(toChunk), ok: total.length }
}

/** First-turn cost: preface rebuilt (cold) vs built and provider-warmed at call start (warm). Time from the call to the first delta. */
async function benchPrewarm(tag: string) {
  const cold: number[] = [], warm: number[] = [], pw: number[] = []
  const first = async () => {
    clearVoiceThread(ctx, agent.id)
    const t0 = now()
    let at = -1
    await runVoiceTurn(ctx, agent, 'what time is it in Tokyo', () => { if (at < 0) at = now() - t0 })
    return at
  }
  for (let i = 0; i < N; i++) {
    try {
      clearPreface(ctx, agent.id); const c = await first(); if (c >= 0) cold.push(c)
      clearPreface(ctx, agent.id); const t0 = now(); await prewarmVoice(ctx, agent); pw.push(now() - t0)
      const w = await first(); if (w >= 0) warm.push(w)
    } catch (e) { notes.push(`prewarm bench error: ${e instanceof Error ? e.message : e}`) }
  }
  row(`first turn to first delta, cold (no prewarm)${tag}`, cold)
  row(`first turn to first delta, after call-start prewarm${tag}`, warm)
  row(`prewarmVoice itself (off the critical path)${tag}`, pw, 'preface build + provider cache warm; OpenAI has no cache prewarm, so only the preface part applies on the fallback')
  notes.push('The TLS pre-connect (warmSpeech) is not measured separately: after the first request the process already holds a keep-alive connection.')
}

// ---- b. TTS ----
const FIRST = 'Sure, the time in Tokyo is'
const FULL = 'Tokyo is thirteen hours ahead of New York, so it is currently early in the morning there, just past seven.'
async function benchTts() {
  const out: Record<string, { hdr: number[]; fb: number[]; tot: number[] }> = {}
  const errs: string[] = []
  for (const [name, text] of [['first chunk (6 words)', FIRST], ['full sentence (~20 words)', FULL]] as const) {
    const o = (out[name] = { hdr: [], fb: [], tot: [] })
    for (let i = 0; i < N; i++) {
      const t0 = now()
      try {
        const { stream } = await speech.synthesize(text, { voice: DEFAULT_VOICE_SETTINGS.openaiVoice })
        o.hdr.push(now() - t0)
        const rd = stream.getReader()
        let got = false
        for (;;) { const { done, value } = await rd.read(); if (value?.length && !got) { got = true; o.fb.push(now() - t0) } if (done) break }
        o.tot.push(now() - t0)
      } catch (e) { errs.push(e instanceof Error ? e.message : String(e)) }
    }
    row(`TTS ${name}: response headers`, o.hdr)
    row(`TTS ${name}: first body byte (TTFB)`, o.fb)
    row(`TTS ${name}: total`, o.tot)
  }
  if (errs.length) notes.push(`TTS errors (${errs.length}): ${[...new Set(errs)].slice(0, 3).join(' | ')}`)
  return { ttfbMed: med(out['first chunk (6 words)']!.fb) }
}

// ---- c. STT ----
const wav = (pcm: Buffer, rate: number) => {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22)
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([h, pcm])
}
/** 24 kHz s16le to 16 kHz (linear, 3 to 2). */
function to16k(pcm: Buffer): Buffer {
  const n = pcm.length >> 1, out = Math.floor((n * 2) / 3), b = Buffer.alloc(out * 2)
  for (let i = 0; i < out; i++) {
    const x = (i * 3) / 2, j = Math.floor(x), fr = x - j
    const a = pcm.readInt16LE(j * 2), c = j + 1 < n ? pcm.readInt16LE((j + 1) * 2) : a
    b.writeInt16LE(Math.round(a + (c - a) * fr), i * 2)
  }
  return b
}
const UTTER_TEXT = 'Hey, can you tell me what the weather is going to be like in Boston this weekend?'
async function benchStt() {
  const errs: string[] = []
  let pcm16: Buffer
  try {
    const res = await fetch('https://api.openai.com/v1/audio/speech', { method: 'POST', headers: { authorization: `Bearer ${okey()}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'gpt-4o-mini-tts', input: UTTER_TEXT, voice: 'alloy', response_format: 'pcm' }) })
    if (!res.ok) throw new Error(`speech ${res.status}`)
    pcm16 = to16k(Buffer.from(await res.arrayBuffer()))
  } catch (e) { notes.push(`STT skipped: could not generate the test utterance (${e instanceof Error ? e.message : e})`); return { liveMed: NaN, fileMed: NaN } }
  const secs = pcm16.length / 32000
  notes.push(`STT utterance: "${UTTER_TEXT}" (${secs.toFixed(1)} s, 16 kHz s16le, streamed in 64 ms frames).`)
  const live: number[] = [], liveBridge: number[] = [], texts: string[] = []
  const FR = 2048 // 64 ms of 16 kHz s16le
  for (let i = 0; i < N; i++) {
    try {
      await new Promise<void>((resolve, reject) => {
        let ready = false, tCommit = 0, b: ReturnType<typeof bridge>
        const timer = setTimeout(() => { b?.close(); reject(new Error('live stt timeout')) }, 30000)
        const down = {
          send(s: string) {
            const m = JSON.parse(s) as { type: string; text?: string; ms?: number; message?: string }
            if (m.type === 'ready') ready = true
            else if (m.type === 'final') { live.push(now() - tCommit); if (m.ms !== undefined) liveBridge.push(m.ms); texts.push(m.text ?? ''); clearTimeout(timer); b.close(); resolve() }
            else if (m.type === 'error' || m.type === 'turn_error') { clearTimeout(timer); b.close(); reject(new Error(m.message)) }
          },
          close() {},
        }
        b = bridge(down, okey()!, { botName: agent.name })
        void (async () => {
          while (!ready) await sleep(10)
          const start = now()
          for (let o = 0, k = 0; o < pcm16.length; o += FR, k++) {
            b.audio(pcm16.subarray(o, Math.min(o + FR, pcm16.length)))
            await sleep(Math.max(0, start + (k + 1) * 64 - now())) // real time
          }
          tCommit = now(); b.control({ type: 'commit' })
        })()
      })
    } catch (e) { errs.push(e instanceof Error ? e.message : String(e)) }
  }
  const liveMed = row('live STT: commit to final transcript', live)
  row('live STT: commit to final (bridge-reported ms)', liveBridge)
  const file: number[] = []
  const tr = openAiFor(ctx)
  for (let i = 0; i < N; i++) {
    const t0 = now()
    try { const r = await tr.transcribe({ bytes: wav(pcm16, 16000), mime: 'audio/wav' }, { fast: true }); file.push(now() - t0); texts.push(r.text) } catch (e) { errs.push(e instanceof Error ? e.message : String(e)) }
  }
  const fileMed = row('file STT: gpt-transcribe upload to text (fast:true)', file, `${(pcm16.length / 1024).toFixed(0)} KB wav`)
  const sample = texts.find(Boolean)
  if (sample) notes.push(`STT sample transcript: "${sample}"`)
  if (errs.length) notes.push(`STT errors (${errs.length}): ${[...new Set(errs)].slice(0, 3).join(' | ')}`)
  return { liveMed, fileMed }
}

// ---- d/e. endpointing + estimate ----
const TRANSCRIPTS = [
  'What time is it?', 'Tell me a fun fact about otters.', 'How are you doing today', 'What is the weather like in Boston',
  'Can you check my calendar and', 'I was thinking that maybe we could', 'Sounds good', 'Remind me to call mom,', 'Draft an email to Sam about the launch plan and the budget for next quarter', '',
]
function endpointing(chunkMed: number, ttfb: number, sttFinal: number) {
  const max = DEFAULT_VOICE_SETTINGS.vadSilenceMs
  const lines = ['| transcript | completeness-driven hold ms | speculates | est. no speculation | est. with speculation |', '|---|---|---|---|---|']
  const holds: number[] = [], nos: number[] = [], sps: number[] = []
  for (const t of TRANSCRIPTS) {
    const hold = holdFor({ text: t, maxMs: max })
    const spec = canSpeculate(t)
    const model = Number.isNaN(chunkMed) || Number.isNaN(ttfb) ? NaN : chunkMed + ttfb
    const no = hold + (Number.isNaN(sttFinal) ? NaN : sttFinal) + model
    // firstAudioMs models the speculative path: the model starts at the speculative transcript (QUIET_MS + stt) and playback waits for the hold.
    const sp = spec ? Math.max(hold + (Number.isNaN(sttFinal) ? NaN : sttFinal), firstAudioMs({ text: t, maxMs: max, sttMs: 0, ttftMs: chunkMed, ttsMs: ttfb })) : no
    lines.push(`| ${t ? `"${t}"` : '(empty / unknown)'} | ${hold} | ${spec ? 'yes' : 'no'} | ${f(no)} | ${f(sp)} |`)
    holds.push(hold); nos.push(no); sps.push(sp)
  }
  rows.push({ stage: `endpoint hold (holdFor, vadSilenceMs=${max}, MIN_HOLD ${MIN_HOLD_MS}, QUIET ${QUIET_MS})`, med: med(holds), p90: p90(holds), n: holds.length, note: 'deterministic, 10 transcripts' })
  rows.push({ stage: 'ESTIMATE end-of-speech to first audio, no speculation', med: med(nos), p90: p90(nos), n: nos.length, note: 'hold + live STT final + (preface+chunk) + TTS TTFB' })
  rows.push({ stage: 'ESTIMATE end-of-speech to first audio, with speculation', med: med(sps), p90: p90(sps), n: sps.length, note: 'max(hold + STT final, firstAudioMs(speculative start))' })
  return lines.join('\n')
}

const sha = (() => { try { return execSync('git rev-parse --short HEAD', { cwd: repo }).toString().trim() } catch { return 'unknown' } })()
async function main() {
  let perTranscript = ''
  if (missing.length) notes.push(`Missing keys: ${missing.join(', ')}. Provider stages that need them were skipped.`)
  let chunkMed = NaN, ttfb = NaN, live = NaN
  if (process.env.CLAUDE_KEY) {
    const r = await benchModel()
    chunkMed = r.chunkMed
    if (!r.ok && process.env.OPENAI_API_KEY) { // e.g. the Anthropic account is out of credit: measure the OpenAI medium tier instead, labelled
      notes.push('The default Anthropic model failed every run (see errors above), so the model rows and estimates below use the OpenAI medium tier, NOT the default.')
      ctx.settings.put({ model: tierModel('openai', 'medium') }, 'owner')
      chunkMed = (await benchModel(' [OpenAI fallback]')).chunkMed
    }
    if (LABEL === 'After') {
      const t = !r.ok ? ' [OpenAI fallback]' : ''
      forceEffort = 'medium'
      await benchModel(`${t} [effort medium, the old setting]`)
      forceEffort = undefined
      await benchPrewarm(t)
    }
  }
  if (process.env.OPENAI_API_KEY) { ttfb = (await benchTts()).ttfbMed; live = (await benchStt()).liveMed }
  perTranscript = endpointing(chunkMed, ttfb, live)
  const table = ['| stage | median ms | p90 ms | n | note |', '|---|---|---|---|---|', ...rows.map((r) => `| ${r.stage} | ${f(r.med)} | ${f(r.p90)} | ${r.n} | ${r.note ?? ''} |`)].join('\n')
  const date = new Date().toISOString().slice(0, 10)
  const body = `## ${LABEL} (${date}, commit ${sha})\n\nN=${N} per stage (p90 is nearest-rank, so with N=5 it is the maximum). Real providers, no cache warm-up beyond what the stages themselves do.\nEstimates assume the live-STT path: the renderer commits at the end of the hold, so STT final lands after the hold; the model-to-first-chunk and TTS TTFB medians above feed the sums.\n\n${table}\n\n### Per-transcript estimate (medians of the stages above)\n\n${perTranscript}\n\n### Notes\n\n${notes.map((n) => `- ${n}`).join('\n')}\n`
  console.log(body)
  const doc = path.join(repo, 'docs/voice-latency.md')
  const head = `# Voice latency\n\nEnd-of-speech to first audio, stage by stage. Client marks (\`[voice] latency …\` console line per turn): hold, STT, sent (spec hit or cold), token, chunk, audio. Server: \`runVoiceTurn\` returns \`{ ms: { preface, ttft, total }, model }\` on the ndjson \`done\` line and logs \`voice turn\`; \`/api/voice/speak\` logs \`speak first byte\`.\n\n## How to run\n\n\`\`\`\npnpm --filter @boathouse/server exec tsx scripts/voice-bench.ts [runs]\n\`\`\`\n\nNeeds OPENAI_API_KEY and CLAUDE_KEY (or ANTHROPIC_API_KEY) in the env, else read from the repo parent \`.env\`. Throwaway data root; about 40 paid calls at N=5. \`[runs] after\` adds the extra comparisons (old effort, prewarm) and rewrites the After section; a plain run rewrites Baseline.\n\n`
  const prev = fs.existsSync(doc) ? fs.readFileSync(doc, 'utf8') : head
  const at = prev.indexOf(`\n## ${LABEL} (`)
  let out: string
  if (at < 0) out = prev.replace(/\n*$/, '\n\n') + body
  else { const end = prev.indexOf('\n## ', at + 4); out = prev.slice(0, at + 1) + body + (end < 0 ? '' : '\n' + prev.slice(end + 1)) }
  fs.mkdirSync(path.dirname(doc), { recursive: true })
  fs.writeFileSync(doc, out)
  made.cleanup()
  process.exit(0)
}
main().catch((e) => { console.error(e); made.cleanup(); process.exit(1) })
