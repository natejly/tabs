export const WAVE_BARS = 5
/** Below this the bars stay flat. Matches the VAD speech floor. */
export const WAVE_FLOOR = 0.02

export type WaveSource = 'user' | 'agent' | 'idle'

/** Agent playback wins while it is actually loud; otherwise the mic; otherwise idle. */
export function waveSource(mic: number, out: number, floor = WAVE_FLOOR): WaveSource {
  if (out > floor) return 'agent'
  if (mic > floor) return 'user'
  return 'idle'
}

/** `__voiceMockAudio` tests pass a partial override. Absent fields keep the live levels. */
export function waveLevels(live: { mic: number; out: number }, forced?: { mic?: number; out?: number } | null): { mic: number; out: number } {
  if (!forced) return live
  return { mic: forced.mic ?? live.mic, out: forced.out ?? live.out }
}
