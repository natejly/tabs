import { base64ToPcm, pcmToBase64 } from './pcm'

export interface RealtimeIo {
  send(json: object): void
  onSpeechStart(): void
  onPartial(text: string): void
  onFinal(text: string): void
  onAudio(pcm: Float32Array): void
  onSpeakDone(): void
  onError(msg: string, fatal: boolean): void
}

/**
 * The client half of the server's Realtime relay (OpenAI only transcribes and reads our text aloud; it never answers).
 * Pure: the caller owns the socket and the AudioContext.
 */
export function createRealtimeLink(io: RealtimeIo) {
  let done: (() => void) | null = null
  let skip = 0 // cancelled responses whose response.done has not arrived yet: their audio and done are ignored
  const finish = () => { const d = done; done = null; d?.(); if (d) io.onSpeakDone() }
  return {
    handle(e: unknown): void {
      const ev = e as { type?: string; transcript?: string; delta?: string; message?: string; error?: { message?: string; code?: string } } | null
      switch (ev?.type) {
        case 'input_audio_buffer.speech_started': io.onSpeechStart(); break
        case 'conversation.item.input_audio_transcription.delta': if (ev.delta) io.onPartial(ev.delta); break
        case 'conversation.item.input_audio_transcription.completed': if (ev.transcript?.trim()) io.onFinal(ev.transcript.trim()); break
        case 'response.output_audio.delta':
        case 'response.audio.delta': if (ev.delta && !skip) io.onAudio(base64ToPcm(ev.delta)); break
        case 'response.done': if (skip) skip--; else finish(); break
        case 'relay.error': io.onError(ev.message ?? 'Voice connection failed', true); break
        case 'error': if (ev.error?.code !== 'response_cancel_not_active') io.onError(ev.error?.message ?? 'Voice connection failed', false); break
      }
    },
    appendAudio(pcm: Float32Array): void { io.send({ type: 'input_audio_buffer.append', audio: pcmToBase64(pcm) }) },
    /** Resolves at the next response.done (or on cancel). One at a time, like the speech queue. */
    speak(text: string): Promise<void> {
      return new Promise((resolve) => { done = resolve; io.send({ type: 'speak', text }) })
    },
    cancel(): void {
      if (!done) return
      // ponytail: assumes an upstream response is live; a cancel that beats its response.create leaves one done to swallow
      skip++
      io.send({ type: 'response.cancel' })
      const d = done; done = null; d()
    },
  }
}
