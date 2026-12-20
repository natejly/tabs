import { speechSpeed, NATURAL_WPM, toSpeakable } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { isQuota, unreachable, upstreamError, TranscriptionError } from '../transcription/errors.js'
import { getOpenAiKey } from '../transcription/key.js'
import type { Deps } from '../transcription/transcriber.js'

/** TTS has no capability slot yet; this is the shape it would take. */
export interface Speech {
  synthesize(text: string, o: { voice: string; speed?: number; signal?: AbortSignal }): Promise<{ stream: ReadableStream<Uint8Array>; mime: string }>
}
/** One fixed brief so every chunk of a reply keeps the same delivery. Later sentences continue; they do not start over. */
export const TTS_INSTRUCTIONS = 'Speak as one person in a live conversation, warm and even. This phrase continues the same thought: keep the same pace and energy, and do not start the phrase like a new announcement. Natural cadence at periods.'
/** OpenAI `speed` for the default conversational rate. 1.0 is the API default and sounds slow; the instructions do not set the rate. */
export const TTS_SPEED = speechSpeed(NATURAL_WPM)
export const OPENAI_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'marin', 'nova', 'onyx', 'sage', 'shimmer', 'verse', 'cedar']

/** Longest wait for response headers before the one retry. */
const HEADERS_MS = 4000

export function openAiSpeech(o: { key(): string | undefined; fetch: typeof fetch; headersMs?: number; onSpoken?(chars: number): void }): Speech {
  return {
    async synthesize(text, opt) {
      const input = toSpeakable(text)
      if (!input) throw new TranscriptionError(400, 'empty', 'Nothing to say.')
      const key = o.key()
      if (!key) throw new TranscriptionError(503, 'no_key', 'Speech needs an OpenAI key.')
      const body = JSON.stringify({ model: 'gpt-4o-mini-tts', input, voice: opt.voice, response_format: 'wav', speed: opt.speed ?? TTS_SPEED, instructions: TTS_INSTRUCTIONS })
      let res: Response | undefined
      // Measured: about 1 in 5-10 requests sat 15-190 s before headers. Give up on the headers early and ask once more.
      for (let attempt = 0; !res; attempt++) {
        const stall = new AbortController()
        const timer = setTimeout(() => stall.abort(), (o.headersMs ?? HEADERS_MS) * (attempt ? 3 : 1)) // the retry gets longer: a second failure drops the sentence
        try {
          res = await o.fetch('https://api.openai.com/v1/audio/speech', {
            method: 'POST',
            headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
            body,
            signal: opt.signal ? AbortSignal.any([opt.signal, stall.signal]) : stall.signal,
          })
        } catch { if (attempt || opt.signal?.aborted) throw unreachable() } finally { clearTimeout(timer) }
      }
      if (!res.ok) throw upstreamError(res.status, res.status === 429 && (await isQuota(res)))
      if (!res.body) throw upstreamError(502)
      o.onSpoken?.(input.length)
      return { stream: res.body, mime: 'audio/wav' }
    },
  }
}

/** slot seam: replace body with the speech slot once the spec adds one */
export const speechFor = (ctx: Ctx, deps: Deps = {}): Speech =>
  openAiSpeech({
    key: () => getOpenAiKey(ctx), fetch: deps.fetch ?? ((u, i) => globalThis.fetch(u, i)),
    // The API sends no usage for speech: ~4 chars per text token; the price row blends in the audio out.
    onSpoken: (chars) => { try { ctx.usage?.record({ source: 'tts', model: 'openai:gpt-4o-mini-tts', tokens: { input: Math.ceil(chars / 4), output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 } }) } catch { /* ledger never fails speech */ } },
  })

/** Opens the TLS connection TTS will use: a cheap authenticated request, dropped at the headers. Fire and forget. */
export function warmSpeech(key: string, f: typeof fetch): void {
  const ac = new AbortController()
  void f('https://api.openai.com/v1/models', { headers: { authorization: `Bearer ${key}` }, signal: ac.signal }).then(() => ac.abort(), () => {}).catch(() => {})
  setTimeout(() => ac.abort(), 5000).unref()
}
