/** Pulls PCM out of a WAV byte stream so playback can start before the file ends. */
export function createWavReader() {
  let buf = new Uint8Array(0)
  let rate = 24000
  let channels = 1
  let dataAt = -1
  const ascii = (i: number) => String.fromCharCode(buf[i]!, buf[i + 1]!, buf[i + 2]!, buf[i + 3]!)
  const u16 = (i: number) => buf[i]! | (buf[i + 1]! << 8)
  const u32 = (i: number) => u16(i) | (u16(i + 2) << 16)
  return {
    rate: () => rate,
    push(chunk: Uint8Array): Int16Array | null {
      const next = new Uint8Array(buf.length + chunk.length)
      next.set(buf)
      next.set(chunk, buf.length)
      buf = next
      if (dataAt < 0) {
        if (buf.length < 44 || ascii(0) !== 'RIFF' || ascii(8) !== 'WAVE') return null
        let o = 12
        while (o + 8 <= buf.length) {
          const id = ascii(o)
          const size = u32(o + 4)
          if (id === 'fmt ' && o + 24 <= buf.length) { channels = u16(o + 10) || 1; rate = u32(o + 12) || 24000 }
          if (id === 'data') { dataAt = o + 8; break }
          if (size > buf.length) return null
          o += 8 + size + (size % 2)
        }
        if (dataAt < 0) return null
      }
      const bytes = buf.length - dataAt
      const even = bytes - (bytes % 2)
      if (even < 2) return null
      const n = even / 2
      const pcm = new Int16Array(channels > 1 ? Math.floor(n / channels) : n)
      for (let i = 0; i < pcm.length; i++) {
        const b = dataAt + (channels > 1 ? i * channels : i) * 2
        let v = u16(b)
        if (v >= 0x8000) v -= 0x10000
        pcm[i] = v
      }
      buf = buf.slice(dataAt + even)
      dataAt = 0
      return pcm
    },
  }
}

/** A minimal PCM WAV, for tests and the e2e voice mock. */
export function tinyWav(samples = 16, rate = 16000): Uint8Array {
  const data = samples * 2
  const b = new Uint8Array(44 + data)
  const w = (s: string, o: number) => { for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i) }
  const u32 = (v: number, o: number) => { b[o] = v & 255; b[o + 1] = (v >> 8) & 255; b[o + 2] = (v >> 16) & 255; b[o + 3] = (v >> 24) & 255 }
  const u16 = (v: number, o: number) => { b[o] = v & 255; b[o + 1] = (v >> 8) & 255 }
  w('RIFF', 0); u32(36 + data, 4); w('WAVE', 8)
  w('fmt ', 12); u32(16, 16); u16(1, 20); u16(1, 22); u32(rate, 24); u32(rate * 2, 28); u16(2, 32); u16(16, 34)
  w('data', 36); u32(data, 40)
  return b
}
