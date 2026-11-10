// Pure PCM helpers: 16 kHz mono 16-bit WAV from AudioContext blocks, so the server can skip ffmpeg.
export const WAV_RATE = 16000

/** Box-average resample (speech only; no real low-pass, whisper does not mind). */
export function downsample(x: Float32Array, from: number, to = WAV_RATE): Float32Array {
  if (from <= to) return x
  const r = from / to, out = new Float32Array(Math.floor(x.length / r))
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * r), b = Math.max(a + 1, Math.floor((i + 1) * r))
    let s = 0
    for (let j = a; j < b; j++) s += x[j]!
    out[i] = s / (b - a)
  }
  return out
}

/** WAV bytes (44-byte header + s16le) of mono float blocks captured at `rate`. */
export function encodeWav16k(blocks: Float32Array[], rate: number): Uint8Array {
  const all = new Float32Array(blocks.reduce((n, b) => n + b.length, 0))
  let at = 0
  for (const b of blocks) { all.set(b, at); at += b.length }
  const pcm = downsample(all, rate), out = new Uint8Array(44 + pcm.length * 2), v = new DataView(out.buffer)
  const tag = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i) }
  tag(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); tag(8, 'WAVEfmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, WAV_RATE, true); v.setUint32(28, WAV_RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  tag(36, 'data'); v.setUint32(40, pcm.length * 2, true)
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, pcm[i]!)) * 32767), true)
  return out
}
