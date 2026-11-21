import { bodyLimit } from 'hono/body-limit'
import type { MiddlewareHandler } from 'hono'
import type { PluginManifest } from '../types.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import { INSTANT_COMMAND_KINDS, INSTANT_COMMAND_TARGETS, VOICE_MODEL_MODES, type VoiceModelMode } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import { log } from '../../log.js'
import { SlotError, type Transcriber } from '../../slots.js'
import { VoiceError } from './errors.js'
import { getOpenAiKey } from './key.js'
import { slidingLimiter } from './limit.js'
import { shouldEndCall } from '../../../../desktop/src/renderer/src/lib/talk/endCall.js'
import { OPENAI_VOICES, speechFor, warmSpeech } from './speech.js'
import { clearPreface, clearVoiceThread, noteVoiceSummary, prewarmVoice, pushVoiceSummary, runVoiceTurn, setVoiceLive, voiceCallLive } from './thread.js'
import { triage } from '../../decisions.js'
import { openAiFor, type Deps } from './transcriber.js'
import { liveUpgrades } from './live.js'
import { voiceTurnRoute } from './route.js'
import { downloadModel, findBrew, installWhisper, isInstalling, localProvision, localStatus, MODELS, setModel, whisperTranscriber, type WhisperDeps } from './whisper.js'
import type { Ctx } from '../../ctx.js'

export { openAiFor }

/** The chosen transcriber; an owner who never chose and has only an OpenAI key still gets dictation (and meetings). */
export function transcriberFor(ctx: Ctx, deps: Deps & WhisperDeps = {}) {
  // OpenAI chosen (or the default): local whisper stands in when there is no key, and when OpenAI refuses or is unreachable (quota, rate limit, outage, offline).
  if (ctx.slots.chosen('transcriber') === 'openai' && !ctx.plugins.isOff('voice') && localStatus(ctx).ready) {
    const local = whisperTranscriber(ctx, deps), oa = openAiFor(ctx, deps)
    const via = async <T>(f: (t: Transcriber) => Promise<T>): Promise<T> => {
      if (!getOpenAiKey(ctx)) return f(local)
      try { return await f(oa) } catch (e) {
        if (!(e instanceof VoiceError) || e.code !== 'provider' || e.auth) throw e
        log.warn('voice', `[stt] OpenAI failed (${e.message}); using local whisper`)
        return f(local)
      }
    }
    return { partial: (a, o) => via((t) => t.partial ? t.partial(a, o) : t.transcribe(a, { ...o, fast: true })), transcribe: (a, o) => via((t) => t.transcribe(a, o)) } satisfies Transcriber
  }
  try { return ctx.slots.get('transcriber') } catch (e) {
    if (e instanceof SlotError && !ctx.settings.get().capabilities.transcriber && getOpenAiKey(ctx)) return openAiFor(ctx, deps)
    throw e
  }
}

const TYPES = ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav']
const MAX_BYTES = 10 * 1024 * 1024
const MAX_CHARS = 4000
const GUIDE = `Voice: a voice conversation is already read aloud from your reply. Do not call voice_speak on it. When the owner types a request to hear something ("say it", "read that out loud"), call voice_speak with the plain words, and also write those words in the chat. While a voice call is open, a short update the person on the call should hear goes to voice_handback, not into a recap of the voice thread. The finished reply is read to them on its own, so do not also hand that back.`

const handbackTool: ToolDef = {
  name: 'voice_handback',
  description: 'Tell the person on the live voice call one short update while you are still working. One or two spoken sentences. The finished reply is read to them automatically, so do not also send that.',
  properties: { text: S('The words to say, one or two sentences') },
  required: ['text'],
  summary: () => 'Update the voice call',
  async run(i, c) {
    const text = str(i.text, 'text').trim()
    if (!text) throw new Error('Nothing to say.')
    if (!voiceCallLive(c.t.agent.id)) return 'No voice call is active.'
    const summary = pushVoiceSummary(c.ctx, c.t.agent.id, text)
    c.ctx.hub.publish('voice', { type: 'summary', agentId: c.t.agent.id, text: summary })
    return 'The voice call will say that at the next pause.'
  },
}

const speakTool: ToolDef = {
  name: 'voice_speak',
  description: 'Speak this reply aloud. Only when the owner typed a request to hear something. A voice conversation is already read aloud, so answer in prose and do not call this.',
  properties: { text: S('The words to speak, plain text, 4000 characters max') },
  required: ['text'],
  endsTurn: true,
  auditRedact: ['text'],
  summary: () => 'Speak the reply',
  async run(i) {
    const text = str(i.text, 'text').trim()
    if (!text) throw new Error('Nothing to say.')
    return 'The app will speak that aloud.'
  },
}

/** A short silent WAV so e2e can play a speak response without calling OpenAI. */
function tinyWav(): Buffer {
  const samples = 16
  const data = samples * 2
  const b = Buffer.alloc(44 + data)
  b.write('RIFF', 0); b.writeUInt32LE(36 + data, 4); b.write('WAVE', 8)
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(data, 40)
  return b
}

/** The voice plugin. Dictation, speech, and a short hand-back into a live call. Not suggested. */
export function makeVoice(deps: Deps & WhisperDeps & { now?: () => number } = {}): PluginManifest {
  return {
    id: 'voice',
    name: 'Voice',
    icon: 'mic',
    version: '1.0.0',
    description: 'Dictation and voice calls',
    tools: [speakTool, handbackTool],
    settings: { fields: [{ key: 'voiceAckMs', kind: 'number', label: 'Spoken acknowledgement delay (ms)', min: 0, max: 5000, default: 1200, legacy: 'voiceAckMs', device: true }] },
    guide: GUIDE,
    hot: [],
    outbound: [],
    suggestable: false,
    listed: true,
    defaultEnabled: true,
    consumes: ['transcriber'],
    upgrades: (ctx) => liveUpgrades(ctx),
    provides: [
      localProvision(deps),
      { slot: 'transcriber', id: 'openai', label: 'OpenAI', description: 'gpt-live-transcribe for calls, gpt-transcribe for dictation and files; uses the OpenAI key', impl: (ctx) => openAiFor(ctx, deps), status: (ctx) => (getOpenAiKey(ctx) ? { state: 'ready' } : { state: 'needs_connection', hint: 'Add an OpenAI API key in Settings > Models, or set up local dictation in Settings > Voice.' }) },
    ],
    status: (ctx) => {
      try { transcriberFor(ctx, deps); return { state: 'ready' } } catch {
        const s = ctx.slots.status('transcriber')
        return { state: 'needs_connection', hint: s.state === 'needs_connection' && s.hint ? s.hint : 'Install whisper.cpp or add an OpenAI API key in Settings > Voice.' }
      }
    },
    turnRoute: voiceTurnRoute,
    turnDone: (ctx, e) => {
      const n = noteVoiceSummary(ctx, e.messageId, e.text)
      if (n) { ctx.hub.publish('voice', { type: 'summary', agentId: n.agentId, text: n.summary }); return }
      if (e.source !== 'user' || !e.text.trim() || !voiceCallLive(e.agentId)) return
      const summary = pushVoiceSummary(ctx, e.agentId, e.text)
      ctx.hub.publish('voice', { type: 'summary', agentId: e.agentId, text: summary })
    },
    onAgentDelete: (ctx, id) => clearVoiceThread(ctx, id),
    routes: (app, ctx) => {
      const guard: MiddlewareHandler = async (c, next) => ctx.plugins.isOff('voice') ? c.json({ error: 'off', message: 'Voice is off in Settings > Plugins' }, 404) : next()
      app.use('/api/voice', guard)
      app.use('/api/voice/*', guard)
      const allow = slidingLimiter(30, 60_000, deps.now) // final transcripts only: nothing else spends it, so the owner's turn is never starved
      const allowSpeak = slidingLimiter(120, 60_000, deps.now) // clause-sized chunks of a reply: many per minute
      const allowPartial = slidingLimiter(120, 60_000, deps.now) // rolling partials and speculative transcripts (?spec=1; the final redoes it if refused)
      const fail = (e: unknown) => {
        if (e instanceof SlotError) return { status: 503 as const, body: { error: 'no_key', message: e.message } } // the chosen engine is not ready; its message says why
        const v = e instanceof VoiceError ? e : new VoiceError(502, 'provider', 'Voice failed. Try again.')
        if (v.code === 'no_key') return { status: 503 as const, body: { error: 'no_key', message: v.message } }
        if (v.code === 'empty') return { status: 400 as const, body: { error: 'empty', message: v.message } }
        return { status: 502 as const, body: { error: 'provider', message: v.message } }
      }

      app.get('/api/voice', (c) => {
        const has = !!getOpenAiKey(ctx), chosen = ctx.slots.chosen('transcriber'), st = ctx.slots.status('transcriber')
        const local = localStatus(ctx)
        // OpenAI chosen with no key falls back to local whisper (see transcriberFor): say so, so the UI can show "Local" instead of "needs a key".
        const stt = chosen === 'openai' && !has && local.ready && !ctx.plugins.isOff('voice')
        const effective = stt ? 'local' : st.state === 'ready' ? st.provider : !ctx.settings.get().capabilities.transcriber && has ? 'openai' : undefined
        const dictation = effective ? { available: true } : { available: false, reason: chosen === 'openai' ? 'no_key' : 'not_installed' }
        return c.json({ dictation, openaiVoices: has ? OPENAI_VOICES : [], transcriber: { chosen, effective, openaiReady: has, ...(stt ? { fallback: true } : {}) }, tts: { engine: has ? 'openai' : 'local' }, local, realtime: { available: has } })
      })

      app.post('/api/voice/live', async (c) => {
        const b = (await c.req.json().catch(() => ({}))) as { agentId?: unknown; on?: unknown }
        const id = typeof b.agentId === 'string' ? b.agentId : ''
        if (!id || !ctx.agents.get(id)) return c.json({ error: 'no_agent', message: 'No such Bot.' }, 404)
        const on = b.on !== false
        setVoiceLive(id, on)
        if (!on) clearPreface(ctx, id)
        else { // fire and forget; neither touches the rate limiters
          void prewarmVoice(ctx, ctx.agents.get(id)!)
          const key = getOpenAiKey(ctx)
          if (key) warmSpeech(key, deps.fetch ?? ((u, i) => globalThis.fetch(u, i)))
        }
        return c.json({ ok: true })
      })

      app.post('/api/voice/end-check', async (c) => {
        const b = (await c.req.json().catch(() => ({}))) as { text?: unknown }
        const text = typeof b.text === 'string' ? b.text.slice(0, 500) : ''
        const end = await shouldEndCall(text, (q, input) => triage(ctx, q, input, { source: 'voice-end' }))
        return c.json({ end })
      })

      // The desktop records an instant command it already ran (kind and a fixed target). This only records: it can act on nothing.
      app.use('/api/voice/command-audit', bodyLimit({ maxSize: 1024, onError: (c) => c.json({ error: 'too_large', message: 'Too large.' }, 413) }))
      app.post('/api/voice/command-audit', async (c) => {
        const no = denyNonOwner(c); if (no) return no
        const b = (await c.req.json().catch(() => ({}))) as { kind?: unknown; target?: unknown }
        if (typeof b.kind !== 'string' || !(INSTANT_COMMAND_KINDS as readonly string[]).includes(b.kind)) return c.json({ error: 'bad_kind', message: 'Unknown command kind.' }, 400)
        // Exact match per kind, checked after the kind itself, so nothing free-form reaches the audit row.
        if (typeof b.target !== 'string' || !INSTANT_COMMAND_TARGETS[b.kind as keyof typeof INSTANT_COMMAND_TARGETS].includes(b.target)) return c.json({ error: 'bad_target', message: 'Bad target.' }, 400)
        ctx.audit.log('instant_command', undefined, { kind: b.kind, target: b.target })
        return c.json({ ok: true })
      })

      app.get('/api/voice/local', (c) => c.json(localStatus(ctx)))
      app.post('/api/voice/local/install', (c) => {
        const no = denyNonOwner(c); if (no) return no
        if (isInstalling()) return c.json({ error: 'busy', message: 'An install is already running.' }, 409)
        if (!findBrew()) return c.json({ error: 'no_brew', message: 'Homebrew was not found. Run brew install whisper-cpp yourself.' }, 400)
        ctx.audit.log('voice.local_install', undefined, {})
        void installWhisper(deps)
        return c.json({ ok: true }, 202)
      })
      app.put('/api/voice/local/model', async (c) => {
        const no = denyNonOwner(c); if (no) return no
        const b = (await c.req.json().catch(() => ({}))) as { model?: unknown }
        const m = MODELS.find((x) => x.id === b.model)
        if (!m) return c.json({ error: 'bad_model', message: 'Unknown model.' }, 400)
        setModel(ctx, m.id)
        ctx.audit.log('voice.local_model', undefined, { model: m.id })
        if (!localStatus(ctx).models.find((x) => x.id === m.id)!.ready) void downloadModel(ctx, m.id, deps)
        return c.json(localStatus(ctx))
      })

      // `use`, not an inline middleware: the app rejects two routes with the same method and path.
      app.use('/api/voice/transcribe', bodyLimit({ maxSize: MAX_BYTES, onError: (c) => c.json({ error: 'too_large', message: 'That recording is too long.' }, 413) }))
      app.post('/api/voice/transcribe', async (c) => {
        if (process.env.BOATHOUSE_VOICE_MOCK === '1') {
          ctx.audit.log('voice.transcribe', undefined, { bytes: 1, ms: 0, ok: true })
          return c.json({ text: 'mocked transcript' })
        }
        const mime = (c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
        if (!TYPES.includes(mime)) return c.json({ error: 'unsupported', message: 'Unsupported audio type.' }, 415)
        const partial = c.req.query('partial') === '1'
        if (!(partial || c.req.query('spec') === '1' ? allowPartial() : allow())) return c.json({ error: 'rate_limited', message: 'Too many voice requests. Try again in a minute.' }, 429)
        const bytes = Buffer.from(await c.req.arrayBuffer())
        if (!bytes.length) return c.json({ error: 'empty', message: 'No audio received.' }, 400)
        const requested = c.req.query('engine')
        if (requested && requested !== 'local' && requested !== 'openai') return c.json({ error: 'bad_engine', message: 'Unknown dictation engine.' }, 400)
        const t0 = Date.now()
        try {
          const audio = { bytes, mime: c.req.header('content-type')! }
          const language = /^[a-z]{2,3}$/i.test(c.req.query('language') ?? '') ? c.req.query('language') : undefined
          const slot = requested === 'openai' ? openAiFor(ctx, deps) : requested === 'local' ? whisperTranscriber(ctx, deps) : transcriberFor(ctx, deps)
          const { text } = partial && slot.partial ? await slot.partial(audio, { language }) : await slot.transcribe(audio, { fast: partial || c.req.query('fast') === '1', language })
          ctx.audit.log(partial ? 'voice.transcribe_partial' : 'voice.transcribe', undefined, { bytes: bytes.length, ms: Date.now() - t0, ok: true })
          return c.json({ text })
        } catch (e) {
          ctx.audit.log(partial ? 'voice.transcribe_partial' : 'voice.transcribe', undefined, { bytes: bytes.length, ms: Date.now() - t0, ok: false })
          const f = fail(e)
          return c.json(f.body, f.status)
        }
      })

      app.post('/api/voice/turn', async (c) => {
        const b = (await c.req.json().catch(() => ({}))) as { agentId?: unknown; text?: unknown; barge?: unknown; model?: unknown }
        const agent = typeof b.agentId === 'string' ? ctx.agents.get(b.agentId) : undefined
        if (!agent) return c.json({ error: 'no_agent', message: 'No such Bot.' }, 404)
        const text = typeof b.text === 'string' ? b.text.trim().slice(0, 2000) : ''
        if (!text) return c.json({ error: 'empty', message: 'Nothing to say.' }, 400)
        if (!allow()) return c.json({ error: 'rate_limited', message: 'Too many voice requests. Try again in a minute.' }, 429)
        const enc = new TextEncoder()
        const stream = new ReadableStream({
          async start(controller) {
            const send = (o: unknown) => controller.enqueue(enc.encode(JSON.stringify(o) + '\n'))
            try {
              const r = await runVoiceTurn(ctx, agent, text, (d) => { if (!c.req.raw.signal.aborted) send({ t: d }) }, c.req.raw.signal, b.barge === true, VOICE_MODEL_MODES.includes(b.model as VoiceModelMode) ? (b.model as VoiceModelMode) : 'auto')
              if (c.req.raw.signal.aborted) return
              send({ done: true, said: r.said, handoff: r.handoff, end: r.end, ms: r.ms, model: r.model })
            } catch (e) {
              send({ error: e instanceof Error ? e.message : 'Voice failed.' })
            } finally { controller.close() }
          },
        })
        return new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } })
      })

      app.use('/api/voice/speak', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: 'too_large', message: 'That text is too long to read aloud.' }, 413) }))
      app.post('/api/voice/speak', async (c) => {
        if (process.env.BOATHOUSE_VOICE_MOCK === '1') return new Response(new Uint8Array(tinyWav()), { headers: { 'content-type': 'audio/wav' } })
        const b = (await c.req.json().catch(() => ({}))) as { text?: unknown; voice?: unknown; speed?: unknown }
        if (typeof b.text !== 'string' || !b.text.trim()) return c.json({ error: 'empty', message: 'Nothing to say.' }, 400)
        if (b.text.length > MAX_CHARS) return c.json({ error: 'too_large', message: 'That text is too long to read aloud.' }, 413)
        if (typeof b.voice !== 'string' || !OPENAI_VOICES.includes(b.voice)) return c.json({ error: 'bad_voice', message: 'Unknown voice.' }, 400)
        if (!allowSpeak()) return c.json({ error: 'rate_limited', message: 'Too many voice requests. Try again in a minute.' }, 429)
        const t0 = Date.now()
        const chars = b.text.length
        try {
          const speed = typeof b.speed === 'number' && b.speed >= 0.25 && b.speed <= 4 ? b.speed : undefined
          const { stream, mime } = await speechFor(ctx, deps).synthesize(b.text, { voice: b.voice, ...(speed ? { speed } : {}), signal: c.req.raw.signal })
          ctx.audit.log('voice.speak', undefined, { chars: b.text.length, ms: Date.now() - t0, ok: true })
          // First body byte, logged once: the headers alone say little about when audio can start.
          let first = true
          const timed = stream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(ch, ctl) { if (first) { first = false; log.info('voice', 'speak first byte', { chars, ms: Date.now() - t0 }) } ctl.enqueue(ch) } }))
          return new Response(timed, { headers: { 'content-type': mime } })
        } catch (e) {
          ctx.audit.log('voice.speak', undefined, { chars: b.text.length, ms: Date.now() - t0, ok: false })
          const f = fail(e)
          return c.json(f.body, f.status)
        }
      })
    },
  }
}

export default makeVoice()
