/** Float32 [-1, 1] -> base64 pcm16 little-endian (the Realtime wire format). */
export function pcmToBase64(pcm: Float32Array): string {
  const v = new DataView(new ArrayBuffer(pcm.length * 2))
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]!))
    v.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  const b = new Uint8Array(v.buffer)
  let bin = ''
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(bin)
}

export function base64ToPcm(b64: string): Float32Array {
  const bin = atob(b64)
  const v = new DataView(new ArrayBuffer(bin.length - (bin.length % 2)))
  for (let i = 0; i < v.byteLength; i++) v.setUint8(i, bin.charCodeAt(i))
  const out = new Float32Array(v.byteLength / 2)
  for (let i = 0; i < out.length; i++) out[i] = v.getInt16(i * 2, true) / 0x8000
  return out
}
