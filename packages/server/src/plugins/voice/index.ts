import { bodyLimit } from 'hono/body-limit'
import { INSTANT_COMMAND_KINDS, INSTANT_COMMAND_TARGETS, SETTINGS_PATHS, type VoiceInfo } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import type { PluginManifest } from '../types.js'
import { SlotError } from '../../slots.js'
import { TranscriptionError } from '../transcription/errors.js'
import { getOpenAiKey } from '../transcription/key.js'
import { openAiFor, type Deps } from '../transcription/transcriber.js'
import { localStatus, whisperTranscriber, type WhisperDeps } from '../transcription/whisper.js'
import { transcriberFor } from '../transcription/index.js'
import { slidingLimiter } from './limit.js'

const TYPES = ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav']
const MAX_BYTES = 10 * 1024 * 1024
const LANG = /^(auto|[a-z]{2,3})$/i

/** Dictation into the composers (chat, coding, the Sessions box). Speech to text itself lives in plugins/transcription; this plugin is the app's mic route and its on/off switch. No Bot tools. */
export function makeVoice(deps: Deps & WhisperDeps & { now?: () => number } = {}): PluginManifest {
  return {
    id: 'voice',
    name: 'Voice',
    icon: 'mic',
    version: '1.0.0',
    description: 'Dictation with the microphone',
    tools: [],
    hot: [],
    outbound: [],
    suggestable: false,
    listed: true,
    defaultEnabled: false, // no Bot tools: dictation is the owner's, so a Bot never needs it listed
    consumes: ['transcriber'],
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

      app.get('/api/voice', (c) => {
        const has = !!getOpenAiKey(ctx), chosen = ctx.slots.chosen('transcriber'), st = ctx.slots.status('transcriber'), local = localStatus(ctx), s = ctx.settings.get()
        // OpenAI chosen with no key falls back to local whisper (transcriberFor): say so, so the UI shows "Local" and not "needs a key".
        const fallback = chosen === 'openai' && !has && local.ready
        const effective = fallback ? 'local' : st.state === 'ready' ? st.provider : !s.capabilities.transcriber && has ? 'openai' : undefined
        const info: VoiceInfo = {
          dictation: effective ? { available: true } : { available: false, reason: chosen === 'openai' ? 'no_key' : 'not_installed' },
          transcriber: { chosen, effective, openaiReady: has, ...(fallback ? { fallback: true } : {}) },
          local, streaming: s.voiceStreaming, language: s.voiceLanguage,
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
      app.use('/api/voice/transcribe', bodyLimit({ maxSize: MAX_BYTES, onError: (c) => c.json({ error: 'too_large', message: 'That recording is too long.' }, 413) }))
      app.post('/api/voice/transcribe', async (c) => {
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
