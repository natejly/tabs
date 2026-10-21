import type { Ctx } from '../../ctx.js'
import { isQuota, unreachable, upstreamError, VoiceError } from './errors.js'
import { getOpenAiKey } from './key.js'

/** The capability-slots `transcriber` shape, plus an optional `fast` hint. */
export interface Transcriber {
  transcribe(audio: { bytes: Buffer; mime: string }, o?: { prompt?: string; language?: string; fast?: boolean }): Promise<{ text: string }>
}
export interface Deps { fetch?: typeof fetch }

const URL = 'https://api.openai.com/v1/audio/transcriptions'
const EXT: Record<string, string> = { 'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/wav': 'wav' }
// Process-lifetime memory: once the account lacks the newer models, stop asking.
let fallback = false
export const resetTranscriberFallback = (): void => { fallback = false }

const modelProblem = async (res: Response): Promise<boolean> => { try { return /model/i.test(await res.clone().text()) } catch { return false } }

export function openAiTranscriber(o: { key(): string | undefined; fetch: typeof fetch }): Transcriber {
  const call = async (key: string, model: string, a: { bytes: Buffer; mime: string }, x: { prompt?: string; language?: string }) => {
    const mime = a.mime.split(';')[0]!.trim().toLowerCase()
    const form = new FormData()
    form.set('model', model)
    form.set('file', new Blob([new Uint8Array(a.bytes)], { type: mime }), `audio.${EXT[mime] ?? 'webm'}`)
    if (x.prompt) form.set('prompt', x.prompt)
    if (x.language) form.set('language', x.language)
    try { return await o.fetch(URL, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form }) } catch { throw unreachable() }
  }
  return {
    async transcribe(audio, opt = {}) {
      const key = o.key()
      if (!key) throw new VoiceError(503, 'no_key', 'Dictation needs an OpenAI key.')
      let model = fallback ? 'whisper-1' : opt.fast ? 'gpt-4o-mini-transcribe' : 'gpt-4o-transcribe'
      let res = await call(key, model, audio, opt)
      // Only a "no such model / no access" answer switches models for good; a 400 about the audio must not.
      if ((res.status === 400 || res.status === 404) && model !== 'whisper-1' && (res.status === 404 || (await modelProblem(res)))) {
        fallback = true
        model = 'whisper-1'
        res = await call(key, model, audio, opt)
      }
      if (!res.ok) throw upstreamError(res.status, res.status === 429 && (await isQuota(res)))
      const j = (await res.json().catch(() => ({}))) as { text?: unknown }
      return { text: typeof j.text === 'string' ? j.text.trim() : '' }
    },
  }
}

/** slot seam: replace body with ctx.slots.get('transcriber') */
export const transcriberFor = (ctx: Ctx, deps: Deps = {}): Transcriber =>
  openAiTranscriber({ key: () => getOpenAiKey(ctx), fetch: deps.fetch ?? ((u, i) => globalThis.fetch(u, i)) })
