import type { Ctx } from '../../ctx.js'
import type { Transcriber } from '../../slots.js'
import { isQuota, unreachable, upstreamError, TranscriptionError } from './errors.js'
import { getOpenAiKey } from './key.js'

export interface Deps { fetch?: typeof fetch }

/** Ledger row for one transcription. The API's own token usage when it sends one, else ~40 audio tokens/s at ~4 kB/s of compressed audio. Local whisper is billing 'local'. */
export function recordStt(ctx: Ctx, model: string, bytes: number, u?: { input_tokens?: unknown; output_tokens?: unknown }, source = 'stt'): void {
  const n = (v: unknown, d: number) => (typeof v === 'number' && v >= 0 ? v : d)
  try { ctx.usage?.record({ source, model, tokens: { input: n(u?.input_tokens, Math.round(bytes / 100)), output: n(u?.output_tokens, 0), cacheRead: 0, cacheWrite: 0, serverTools: 0 } }) } catch { /* the ledger never fails a transcript */ }
}

const URL = 'https://api.openai.com/v1/audio/transcriptions'
const EXT: Record<string, string> = { 'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/wav': 'wav' }
/** File transcription model (also the live call's fallback when the realtime session fails). */
export const FILE_MODEL = 'gpt-transcribe'
/**
 * Used only when the account has no access to gpt-transcribe.
 * DEPRECATED: OpenAI shuts gpt-4o-transcribe (and whisper-1, gpt-4o-mini-transcribe, gpt-4o-transcribe-diarize)
 * down on February 26, 2027. Remove this fallback by then.
 */
export const LEGACY_MODEL = 'gpt-4o-transcribe'
// Process-lifetime memory: once the account lacks the newer model, stop asking.
let fallback = false
export const resetTranscriberFallback = (): void => { fallback = false }

const modelProblem = async (res: Response): Promise<boolean> => { try { return /model/i.test(await res.clone().text()) } catch { return false } }

export function openAiTranscriber(o: { key(): string | undefined; fetch: typeof fetch; onUsage?(model: string, bytes: number, usage: { input_tokens?: unknown; output_tokens?: unknown } | undefined): void; timeoutMs?: number }): Transcriber {
  const call = async (key: string, model: string, a: { bytes: Buffer; mime: string }, x: { prompt?: string; language?: string }) => {
    const mime = a.mime.split(';')[0]!.trim().toLowerCase()
    const form = new FormData()
    form.set('model', model)
    form.set('file', new Blob([new Uint8Array(a.bytes)], { type: mime }), `audio.${EXT[mime] ?? 'webm'}`)
    if (x.prompt) form.set('prompt', x.prompt)
    // gpt-transcribe takes a `languages` array (never send the legacy `language` with it); the legacy model keeps `language`.
    if (model !== LEGACY_MODEL) form.append('keywords[]', 'Tabs')
    if (x.language && x.language !== 'auto') { if (model === LEGACY_MODEL) form.set('language', x.language); else form.append('languages[]', x.language) }
    try { return await o.fetch(URL, { method: 'POST', signal: AbortSignal.timeout(o.timeoutMs ?? 60_000), headers: { authorization: `Bearer ${key}` }, body: form }) } catch { throw unreachable() }
  }
  const post = async (key: string, model: string, audio: { bytes: Buffer; mime: string }, opt: { prompt?: string; language?: string }) => {
    const res = await call(key, model, audio, opt)
    if (!res.ok) throw upstreamError(res.status, res.status === 429 && (await isQuota(res)))
    const j = (await res.json().catch(() => ({}))) as { text?: unknown; usage?: { input_tokens?: unknown; output_tokens?: unknown } }
    o.onUsage?.(model, audio.bytes.length, j.usage)
    return { text: typeof j.text === 'string' ? j.text.trim() : '' }
  }
  return {
    // A rolling guess while the owner still speaks; it never flips the process-wide fallback.
    async partial(audio, opt = {}) {
      const key = o.key()
      if (!key) throw new TranscriptionError(503, 'no_key', 'Transcription needs an OpenAI key.')
      return post(key, fallback ? LEGACY_MODEL : FILE_MODEL, audio, opt)
    },
    async transcribe(audio, opt = {}) {
      const key = o.key()
      if (!key) throw new TranscriptionError(503, 'no_key', 'Transcription needs an OpenAI key.')
      // `fast` no longer picks a smaller model: gpt-4o-mini-transcribe is deprecated; live calls get speed from the realtime session instead.
      let model = fallback ? LEGACY_MODEL : FILE_MODEL
      let res = await call(key, model, audio, opt)
      // Only a "no such model / no access" answer switches models for good; a 400 about the audio must not.
      if ((res.status === 400 || res.status === 404) && model !== LEGACY_MODEL && (res.status === 404 || (await modelProblem(res)))) {
        fallback = true
        model = LEGACY_MODEL
        res = await call(key, model, audio, opt)
      }
      if (!res.ok) throw upstreamError(res.status, res.status === 429 && (await isQuota(res)))
      const j = (await res.json().catch(() => ({}))) as { text?: unknown; usage?: { input_tokens?: unknown; output_tokens?: unknown } }
      o.onUsage?.(model, audio.bytes.length, j.usage)
      return { text: typeof j.text === 'string' ? j.text.trim() : '' }
    },
  }
}

/** The `transcriber:openai` provision's implementation (the key is read per call, so a key added later works without a restart). */
export const openAiFor = (ctx: Ctx, deps: Deps = {}): Transcriber =>
  openAiTranscriber({ key: () => getOpenAiKey(ctx), fetch: deps.fetch ?? ((u, i) => globalThis.fetch(u, i)), onUsage: (m, bytes, u) => recordStt(ctx, `openai:${m}`, bytes, u) })
