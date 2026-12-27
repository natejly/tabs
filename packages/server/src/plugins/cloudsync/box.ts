import { gunzipSync, gzipSync } from 'node:zlib'
import { seal, unseal } from '../backup/crypto.js'

/** What an item is travels inside its seal, so the store cannot hand one item back as another. */
export const TAMPERED = 'This item in Tabs Cloud was changed or damaged, so it was not opened.'

export const pack = (key: Buffer, space: string, itemKey: string, data: unknown): Buffer =>
  seal(key, gzipSync(Buffer.from(JSON.stringify({ v: 1, space, key: itemKey, data }))))

/** `max` caps what the payload may unpack to: the bytes come from a server, and a small one can unpack to any size. */
export function unpack(key: Buffer, space: string, itemKey: string, blob: Buffer, max: number): unknown {
  let p: { v?: unknown; space?: unknown; key?: unknown; data?: unknown }
  try { p = JSON.parse(gunzipSync(unseal(key, blob), { maxOutputLength: max }).toString('utf8')) } catch { throw new Error(TAMPERED) }
  if (p?.v !== 1 || p.space !== space || p.key !== itemKey) throw new Error(TAMPERED)
  return p.data
}
