/**
 * The transcription seam. Overlaps with the voice agent's own transcribe code (branch b3/voice);
 * unify once both are merged. plugins/voice is deliberately not touched here.
 */
export interface Transcriber {
  id: string
  transcribe(audio: { bytes: Buffer; mime: string }, opts: { prompt?: string; language?: string }): Promise<{ text: string }>
}

const URL_ = 'https://api.openai.com/v1/audio/transcriptions'

/** Errors are plain sentences; never the key or the upstream body. */
export function openAiTranscriber(key: string, fetchImpl: typeof fetch = fetch): Transcriber {
  const call = async (model: string, audio: { bytes: Buffer; mime: string }, opts: { prompt?: string; language?: string }): Promise<Response> => {
    const form = new FormData()
    form.set('model', model)
    form.set('response_format', 'json')
    if (opts.prompt) form.set('prompt', opts.prompt)
    if (opts.language) form.set('language', opts.language)
    form.set('file', new Blob([new Uint8Array(audio.bytes)], { type: audio.mime }), audio.mime.includes('mp4') ? 'chunk.m4a' : 'chunk.webm')
    return fetchImpl(URL_, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form })
  }
  return {
    id: 'openai',
    async transcribe(audio, opts) {
      let res: Response
      try {
        res = await call('gpt-4o-transcribe', audio, opts)
        if ([400, 403, 404].includes(res.status)) res = await call('whisper-1', audio, opts)
      } catch {
        throw new Error('Could not reach OpenAI to transcribe. Check the internet connection.')
      }
      if (res.status === 401 || res.status === 403) throw new Error("OpenAI didn't accept the API key. Check it in Settings.")
      if (res.status === 429) throw new Error('OpenAI is rate limiting transcription. It will retry shortly.')
      if (!res.ok) throw new Error(`OpenAI could not transcribe this audio (error ${res.status}).`)
      const j = (await res.json().catch(() => ({}))) as { text?: unknown }
      return { text: typeof j.text === 'string' ? j.text : '' }
    },
  }
}
