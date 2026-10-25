import { speechSpeed, NATURAL_WPM, toSpeakable } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { isQuota, unreachable, upstreamError, VoiceError } from './errors.js'
import { getOpenAiKey } from './key.js'
import type { Deps } from './transcriber.js'

/** TTS has no capability slot yet; this is the shape it would take. */
export interface Speech {
  synthesize(text: string, o: { voice: string; speed?: number; signal?: AbortSignal }): Promise<{ stream: ReadableStream<Uint8Array>; mime: string }>
}
/** One fixed brief so every chunk of a reply keeps the same delivery. Later sentences continue; they do not start over. */
export const TTS_INSTRUCTIONS = 'Speak as one person in a live conversation, warm and even. This phrase continues the same thought: keep the same pace and energy, and do not start the phrase like a new announcement. Natural cadence at periods.'
/** OpenAI `speed` for the default conversational rate. 1.0 is the API default and sounds slow; the instructions do not set the rate. */
export const TTS_SPEED = speechSpeed(NATURAL_WPM)
export const OPENAI_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'marin', 'nova', 'onyx', 'sage', 'shimmer', 'verse', 'cedar']

export function openAiSpeech(o: { key(): string | undefined; fetch: typeof fetch }): Speech {
  return {
    async synthesize(text, opt) {
      const input = toSpeakable(text)
      if (!input) throw new VoiceError(400, 'empty', 'Nothing to say.')
      const key = o.key()
      if (!key) throw new VoiceError(503, 'no_key', 'Speech needs an OpenAI key.')
      let res: Response
      try {
        res = await o.fetch('https://api.openai.com/v1/audio/speech', {
          method: 'POST',
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'gpt-4o-mini-tts', input, voice: opt.voice, response_format: 'wav', speed: opt.speed ?? TTS_SPEED, instructions: TTS_INSTRUCTIONS }),
          signal: opt.signal,
        })
      } catch { throw unreachable() }
      if (!res.ok) throw upstreamError(res.status, res.status === 429 && (await isQuota(res)))
      if (!res.body) throw upstreamError(502)
      return { stream: res.body, mime: 'audio/wav' }
    },
  }
}

/** slot seam: replace body with the speech slot once the spec adds one */
export const speechFor = (ctx: Ctx, deps: Deps = {}): Speech =>
  openAiSpeech({ key: () => getOpenAiKey(ctx), fetch: deps.fetch ?? ((u, i) => globalThis.fetch(u, i)) })
