import { bodyLimit } from 'hono/body-limit'
import type { PluginManifest } from '../types.js'
import { SlotError } from '../../slots.js'
import { VoiceError } from './errors.js'
import { getOpenAiKey } from './key.js'
import { slidingLimiter } from './limit.js'
import { OPENAI_VOICES, speechFor } from './speech.js'
import { openAiFor, type Deps } from './transcriber.js'

const TYPES = ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav']
const MAX_BYTES = 10 * 1024 * 1024
const MAX_CHARS = 4000

/** The voice plugin. Dictation and speech only: no Bot tools, so nothing here is policy-gated or suggested. */
export function makeVoice(deps: Deps & { now?: () => number } = {}): PluginManifest {
  return {
    id: 'voice',
    name: 'Voice',
    icon: 'mic',
    version: '1.0.0',
    description: 'Dictation and voice calls',
    tools: [],
    hot: [],
    outbound: [],
    suggestable: false,
    defaultEnabled: true,
    consumes: ['transcriber'],
    provides: [{ slot: 'transcriber', id: 'openai', label: 'OpenAI', description: 'gpt-4o-transcribe with whisper-1 as the fallback; uses the OpenAI key', impl: (ctx) => openAiFor(ctx, deps) }],
    status: (ctx) => (getOpenAiKey(ctx) ? { state: 'ready' } : { state: 'needs_connection', hint: 'Dictation needs an OpenAI key' }),
    routes: (app, ctx) => {
      const allow = slidingLimiter(30, 60_000, deps.now) // final transcripts only: nothing else spends it, so the owner's turn is never starved
      const allowSpeak = slidingLimiter(120, 60_000, deps.now) // clause-sized chunks of a reply: many per minute
      const allowPartial = slidingLimiter(120, 60_000, deps.now) // rolling partials and speculative transcripts (?spec=1; the final redoes it if refused)
      const fail = (e: unknown) => {
        if (e instanceof SlotError) return { status: 503 as const, body: { error: 'no_key', message: e.message } } // the chosen engine is not ready; its message says why
        const v = e instanceof VoiceError ? e : new VoiceError(502, 'provider', 'Voice failed. Try again.')
        return v.code === 'no_key' ? { status: 503 as const, body: { error: 'no_key', message: v.message } } : { status: 502 as const, body: { error: 'provider', message: v.message } }
      }

      app.get('/api/voice', (c) => {
        const has = !!getOpenAiKey(ctx)
        return c.json({ dictation: has ? { available: true } : { available: false, reason: 'no_key' }, openaiVoices: has ? OPENAI_VOICES : [] })
      })

      // `use`, not an inline middleware: the app rejects two routes with the same method and path.
      app.use('/api/voice/transcribe', bodyLimit({ maxSize: MAX_BYTES, onError: (c) => c.json({ error: 'too_large', message: 'That recording is too long.' }, 413) }))
      app.post('/api/voice/transcribe', async (c) => {
        const mime = (c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
        if (!TYPES.includes(mime)) return c.json({ error: 'unsupported', message: 'Unsupported audio type.' }, 415)
        const partial = c.req.query('partial') === '1'
        if (!(partial || c.req.query('spec') === '1' ? allowPartial() : allow())) return c.json({ error: 'rate_limited', message: 'Too many voice requests. Try again in a minute.' }, 429)
        const bytes = Buffer.from(await c.req.arrayBuffer())
        if (!bytes.length) return c.json({ error: 'empty', message: 'No audio received.' }, 400)
        const t0 = Date.now()
        try {
          const audio = { bytes, mime: c.req.header('content-type')! }
          const language = /^[a-z]{2,3}$/i.test(c.req.query('language') ?? '') ? c.req.query('language') : undefined
          const slot = ctx.slots.get('transcriber')
          const { text } = partial && slot.partial ? await slot.partial(audio, { language }) : await slot.transcribe(audio, { fast: partial || c.req.query('fast') === '1', language })
          ctx.audit.log(partial ? 'voice.transcribe_partial' : 'voice.transcribe', undefined, { bytes: bytes.length, ms: Date.now() - t0, ok: true })
          return c.json({ text })
        } catch (e) {
          ctx.audit.log(partial ? 'voice.transcribe_partial' : 'voice.transcribe', undefined, { bytes: bytes.length, ms: Date.now() - t0, ok: false })
          const f = fail(e)
          return c.json(f.body, f.status)
        }
      })

      app.use('/api/voice/speak', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: 'too_large', message: 'That text is too long to read aloud.' }, 413) }))
      app.post('/api/voice/speak', async (c) => {
        const b = (await c.req.json().catch(() => ({}))) as { text?: unknown; voice?: unknown }
        if (typeof b.text !== 'string' || !b.text.trim()) return c.json({ error: 'empty', message: 'Nothing to say.' }, 400)
        if (b.text.length > MAX_CHARS) return c.json({ error: 'too_large', message: 'That text is too long to read aloud.' }, 413)
        if (typeof b.voice !== 'string' || !OPENAI_VOICES.includes(b.voice)) return c.json({ error: 'bad_voice', message: 'Unknown voice.' }, 400)
        if (!allowSpeak()) return c.json({ error: 'rate_limited', message: 'Too many voice requests. Try again in a minute.' }, 429)
        const t0 = Date.now()
        try {
          const { stream, mime } = await speechFor(ctx, deps).synthesize(b.text, { voice: b.voice, signal: c.req.raw.signal })
          ctx.audit.log('voice.speak', undefined, { chars: b.text.length, ms: Date.now() - t0, ok: true })
          return new Response(stream, { headers: { 'content-type': mime } })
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
