import type { AppleSttEvent } from '@boathouse/protocol'

/** One stdin frame: kind byte, little-endian u32 length, payload. */
export function sttFrame(kind: 'S' | 'A' | 'C' | 'D' | 'M', payload?: Uint8Array): Uint8Array {
  const body = payload ?? new Uint8Array(0)
  const out = new Uint8Array(5 + body.length)
  out[0] = kind.charCodeAt(0)
  new DataView(out.buffer).setUint32(1, body.length, true)
  out.set(body, 5)
  return out
}

/** A helper stdout line, or null when it is not one of ours. */
export function parseSttLine(line: string): AppleSttEvent | null {
  let m: { t?: unknown; text?: unknown; message?: unknown }
  try { m = JSON.parse(line) } catch { return null }
  if (m.t === 'ready') return { t: 'ready' }
  if (m.t === 'done') return { t: 'done' }
  if ((m.t === 'partial' || m.t === 'final') && typeof m.text === 'string') return { t: m.t, text: m.text }
  if (m.t === 'error') return { t: 'error', message: typeof m.message === 'string' ? m.message : 'speech failed' }
  return null
}

