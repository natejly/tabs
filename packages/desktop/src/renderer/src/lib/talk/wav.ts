/** 16-bit mono PCM WAV from float samples in [-1, 1]. */
export function encodeWav(pcm: Float32Array, sampleRate: number): Uint8Array {
  const out = new Uint8Array(44 + pcm.length * 2)
  const v = new DataView(out.buffer)
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  str(36, 'data'); v.setUint32(40, pcm.length * 2, true)
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]!))
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return out
}
export const wavBlob = (pcm: Float32Array, sampleRate: number): Blob => new Blob([encodeWav(pcm, sampleRate) as BlobPart], { type: 'audio/wav' })

/** Any recorded clip to 16 kHz mono WAV in the page, so local whisper needs no ffmpeg. Throws when the browser cannot decode it. */
export async function clipToWav(blob: Blob): Promise<Blob> {
  if (blob.type.startsWith('audio/wav')) return blob
  const ctx = new OfflineAudioContext(1, 1, 16000)
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer())
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(buf.duration * 16000)), 16000)
  const src = off.createBufferSource()
  src.buffer = buf; src.connect(off.destination); src.start()
  return wavBlob((await off.startRendering()).getChannelData(0), 16000)
}
