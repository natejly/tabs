import { bodyLimit } from 'hono/body-limit'
import { INSTANT_COMMAND_KINDS, INSTANT_COMMAND_TARGETS, SETTINGS_PATHS, type VoiceInfo } from '@boathouse/protocol'
import { denyNonApp, denyNonOwner } from '../../auth.js'
import type { PluginManifest } from '../types.js'
import { SlotError } from '../../slots.js'
import { TranscriptionError } from '../transcription/errors.js'
import { getOpenAiKey } from '../transcription/key.js'
import { openAiFor, type Deps } from '../transcription/transcriber.js'
import { localStatus, whisperTranscriber, type WhisperDeps } from '../transcription/whisper.js'
import { transcriberFor } from '../transcription/index.js'
import { slidingLimiter } from './limit.js'
import { OPENAI_VOICES, speechFor } from './speech.js'
import { liveUpgrades } from './live.js'
import { clearVoiceThread, pushVoiceLine, setVoiceLive, voiceCallLive, voiceThread } from './thread.js'
import { S, str, botIdOf, type ToolDef } from '../../tools/types.js'

const TYPES = ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav']
const MAX_BYTES = 10 * 1024 * 1024, OWNER_BYTES = 25 * 1024 * 1024 // 25 MB is the most OpenAI takes
const LANG = /^(auto|[a-z]{2,3})$/i
const MAX_SPEAK_CHARS = 4000
const GUIDE = `Voice: a voice call is already read aloud from your reply, so do not call voice_speak on it. When the owner types a request to hear something ("say it", "read that out loud"), call voice_speak with the plain words and also write them in the chat. While a voice call is open, a short update the person on the call should hear goes to voice_handback. The finished reply is read to them on its own, so do not also hand that back.`

/** Tells the live call one short update. The desktop's Talk call watches for this tool card and says it at the next pause. */
const handbackTool: ToolDef = {
  name: 'voice_handback',
  description: 'Tell the person on the live voice call one short update while you are still working. One or two spoken sentences. The finished reply is read to them automatically, so do not also send that.',
  properties: { text: S('The words to say, one or two sentences') },
  required: ['text'],
  summary: () => 'Update the voice call',
  async run(i, c) {
    const text = str(i.text, 'text').trim()
    if (!text) throw new Error('Nothing to say.')
    const id = botIdOf(c.t)
    if (!voiceCallLive(id)) return 'No voice call is active.'
    pushVoiceLine(c.ctx, id, text)
    return 'The voice call will say that at the next pause.'
  },
}

/** Speak this reply aloud, only when the owner typed a request to hear it. The desktop speaks the words from the tool card. */
const speakTool: ToolDef = {
  name: 'voice_speak',
  description: 'Speak this reply aloud. Only when the owner typed a request to hear something. A voice conversation is already read aloud, so answer in prose and do not call this.',
  properties: { text: S(`The words to speak, plain text, ${MAX_SPEAK_CHARS} characters max`) },
  required: ['text'],
  endsTurn: true,
  auditRedact: ['text'],
  summary: () => 'Speak the reply',
  async run(i) {
    const text = str(i.text, 'text').trim()
    if (!text) throw new Error('Nothing to say.')
    if (text.length > MAX_SPEAK_CHARS) throw new Error(`Too long to speak (${MAX_SPEAK_CHARS} characters max).`)
    return 'The app will speak that aloud.'
  },
}

/** A short silent WAV so e2e can play a speak response without calling a provider. */
function tinyWav(): Buffer {
  const data = 32, b = Buffer.alloc(44 + data)
  b.write('RIFF', 0); b.writeUInt32LE(36 + data, 4); b.write('WAVE', 8)
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(data, 40)
  return b
}

/** Dictation into the composers (chat, coding, the Sessions box). Speech to text itself lives in plugins/transcription; this plugin is the app's mic route and its on/off switch. No Bot tools. */
export function makeVoice(deps: Deps & WhisperDeps & { now?: () => number } = {}): PluginManifest {
  return {
    id: 'voice',
    name: 'Voice',
    icon: 'mic',
    version: '1.0.0',
    description: 'Dictation, Talk mode, and two Bot tools: say a reply aloud, and update a live call',
    tools: [speakTool, handbackTool],
    guide: GUIDE,
    onAgentDelete: (ctx, id) => clearVoiceThread(ctx, id),
    hot: [],
    outbound: [],
    suggestable: false,
    listed: true,
    defaultEnabled: false, // a Bot adds Voice for voice_speak and voice_handback (every Bot carrying them would cost about 500 prompt tokens); dictation and Talk are the owner's and need no Bot setting
    consumes: ['transcriber'],
    upgrades: (ctx) => liveUpgrades(ctx),
    status: (ctx) => {
      try { transcriberFor(ctx, deps); return { state: 'ready' } } catch {
        const s = ctx.slots.status('transcriber')
        return { state: 'needs_connection', hint: s.state === 'needs_connection' && s.hint ? s.hint : `Set up local speech in ${SETTINGS_PATHS.voice}.` }
      }
    },
    routes: (app, ctx) => {
      app.use('/api/voice', async (c, next) => (ctx.plugins.isOff('voice') ? c.json({ error: 'off', message: `Voice is off in ${SETTINGS_PATHS.builtIn}` }, 404) : next()))
      app.use('/api/voice/*', async (c, next) => (ctx.plugins.isOff('voice') ? c.json({ error: 'off', message: `Voice is off in ${SETTINGS_PATHS.builtIn}` }, 404) : next()))
      const allow = slidingLimiter(30, 60_000, deps.now) // final transcripts only, so the owner's own dictation is never starved by partials
      const allowPartial = slidingLimiter(120, 60_000, deps.now) // rolling partials while recording
      const allowSpeak = slidingLimiter(120, 60_000, deps.now) // clause-sized chunks of a reply: many per minute

      app.get('/api/voice', (c) => {
        const has = !!getOpenAiKey(ctx), chosen = ctx.slots.chosen('transcriber'), st = ctx.slots.status('transcriber'), local = localStatus(ctx), s = ctx.settings.get()
        // OpenAI chosen with no key falls back to local whisper (transcriberFor): say so, so the UI shows "Local" and not "needs a key".
        const fallback = chosen === 'openai' && !has && local.ready
        const effective = fallback ? 'local' : st.state === 'ready' ? st.provider : !s.capabilities.transcriber && has ? 'openai' : undefined
        const info: VoiceInfo = {
          dictation: effective ? { available: true } : { available: false, reason: chosen === 'openai' ? 'no_key' : 'not_installed' },
          transcriber: { chosen, effective, openaiReady: has, ...(fallback ? { fallback: true } : {}) },
          local, streaming: s.voiceStreaming, language: s.voiceLanguage,
          live: { enabled: s.voiceLive, ready: s.voiceLive && has },
          // Spoken replies: OpenAI speech needs a key (Tabs stores none today, so this is the Mac voice until one exists).
          tts: has ? { engine: 'openai', voices: OPENAI_VOICES } : { engine: 'local', voices: [] },
        }
        return c.json(info)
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

      // `use`, not an inline middleware: the app rejects two routes with the same method and path.
      app.use('/api/voice/speak', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: 'too_large', message: 'That text is too long to read aloud.' }, 413) }))
      // Talk mode's spoken replies in the cloud voice: one clause-sized chunk per request, the audio streamed back as WAV.
      app.post('/api/voice/speak', async (c) => {
        const no = denyNonApp(c); if (no) return no // spends the owner's key: not a web side panel or bridge token
        const b = (await c.req.json().catch(() => ({}))) as { text?: unknown; voice?: unknown; speed?: unknown }
        if (typeof b.text !== 'string' || !b.text.trim()) return c.json({ error: 'empty', message: 'Nothing to say.' }, 400)
        if (b.text.length > MAX_SPEAK_CHARS) return c.json({ error: 'too_large', message: 'That text is too long to read aloud.' }, 413)
        if (typeof b.voice !== 'string' || !OPENAI_VOICES.includes(b.voice)) return c.json({ error: 'bad_voice', message: 'Unknown voice.' }, 400)
        if (process.env.BOATHOUSE_VOICE_MOCK === '1') return new Response(new Uint8Array(tinyWav()), { headers: { 'content-type': 'audio/wav' } })
        if (!allowSpeak()) return c.json({ error: 'rate_limited', message: 'Too many voice requests. Try again in a minute.' }, 429)
        const t0 = Date.now()
        try {
          const speed = typeof b.speed === 'number' && b.speed >= 0.25 && b.speed <= 4 ? b.speed : undefined
          const { stream, mime } = await speechFor(ctx, deps).synthesize(b.text, { voice: b.voice, ...(speed ? { speed } : {}), signal: c.req.raw.signal })
          ctx.audit.log('voice.speak', undefined, { chars: b.text.length, ms: Date.now() - t0, ok: true })
          return new Response(stream, { headers: { 'content-type': mime } })
        } catch (e) {
          ctx.audit.log('voice.speak', undefined, { chars: b.text.length, ms: Date.now() - t0, ok: false })
          if (e instanceof SlotError) return c.json({ error: 'no_key', message: e.message }, 503)
          const v = e instanceof TranscriptionError ? e : new TranscriptionError(502, 'provider', 'Speech failed. Try again.')
          return c.json({ error: v.code === 'no_key' ? 'no_key' : v.code === 'empty' ? 'empty' : 'provider', message: v.message }, v.code === 'no_key' ? 503 : v.code === 'empty' ? 400 : 502)
        }
      })

      // The desktop says a call opened or closed, so voice_handback knows whether anyone is listening. The thread lists what was handed back.
      app.post('/api/voice/call', async (c) => {
        const no = denyNonOwner(c); if (no) return no
        const b = (await c.req.json().catch(() => ({}))) as { agentId?: unknown; live?: unknown }
        if (typeof b.agentId !== 'string' || !ctx.agents.get(b.agentId) || typeof b.live !== 'boolean') return c.json({ error: 'bad_request', message: 'Say which Bot and whether the call is open.' }, 400)
        setVoiceLive(b.agentId, b.live)
        return c.json({ ok: true })
      })
      app.get('/api/voice/thread/:agentId', (c) => {
        const no = denyNonOwner(c); if (no) return no
        const id = c.req.param('agentId')
        if (!ctx.agents.get(id)) return c.json({ error: 'not_found', message: 'No such Bot.' }, 404)
        return c.json({ live: voiceCallLive(id), lines: voiceThread(ctx, id) })
      })

      const upTo = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => c.json({ error: 'too_large', message: 'That recording is too long.' }, 413) })
      const own = upTo(OWNER_BYTES), others = upTo(MAX_BYTES)
      app.use('/api/voice/transcribe', (c, next) => (denyNonOwner(c) ? others : own)(c, next))
      app.post('/api/voice/transcribe', async (c) => {
        const no = denyNonApp(c); if (no) return no
        if (process.env.BOATHOUSE_VOICE_MOCK === '1') { ctx.audit.log('voice.transcribe', undefined, { bytes: 1, ms: 0, ok: true }); return c.json({ text: 'mocked transcript' }) }
        const mime = (c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
        if (!TYPES.includes(mime)) return c.json({ error: 'unsupported', message: 'Unsupported audio type.' }, 415)
        const partial = c.req.query('partial') === '1'
        if (!(partial ? allowPartial() : allow())) return c.json({ error: 'rate_limited', message: 'Too many voice requests. Try again in a minute.' }, 429)
        const bytes = Buffer.from(await c.req.arrayBuffer())
        if (!bytes.length) return c.json({ error: 'empty', message: 'No audio received.' }, 400)
        const requested = c.req.query('engine')
        if (requested && requested !== 'local' && requested !== 'openai') return c.json({ error: 'bad_engine', message: 'Unknown dictation engine.' }, 400)
        const asked = c.req.query('language')
        if (asked && !LANG.test(asked)) return c.json({ error: 'bad_language', message: 'Unknown language.' }, 400)
        const language = (asked ?? ctx.settings.get().voiceLanguage).toLowerCase()
        const t0 = Date.now(), act = partial ? 'voice.transcribe_partial' : 'voice.transcribe'
        try {
          const audio = { bytes, mime: c.req.header('content-type')! }
          const slot = requested === 'openai' ? openAiFor(ctx, deps) : requested === 'local' ? whisperTranscriber(ctx, deps) : transcriberFor(ctx, deps)
          const { text } = partial && slot.partial ? await slot.partial(audio, { language }) : await slot.transcribe(audio, { fast: partial, language })
          ctx.audit.log(act, undefined, { bytes: bytes.length, ms: Date.now() - t0, ok: true })
          return c.json({ text })
        } catch (e) {
          ctx.audit.log(act, undefined, { bytes: bytes.length, ms: Date.now() - t0, ok: false })
          if (e instanceof SlotError) return c.json({ error: 'no_key', message: e.message }, 503)
          const v = e instanceof TranscriptionError ? e : new TranscriptionError(502, 'provider', 'Dictation failed. Try again.')
          return c.json({ error: v.code === 'no_key' ? 'no_key' : v.code === 'empty' ? 'empty' : 'provider', message: v.message }, v.code === 'no_key' ? 503 : v.code === 'empty' ? 400 : 502)
        }
      })
    },
  }
}

export default makeVoice()
