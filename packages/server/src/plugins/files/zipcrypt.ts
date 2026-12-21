import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { PasswordError } from './unlock.js'

/**
 * Password-protected zips (ZipCrypto and WinZip AES), read straight from the central directory because JSZip cannot open them.
 * Nothing is written to disk and a single entry only inflates up to the size its own header claims (the caller caps that).
 */
export interface ZipEntry { name: string; dir: boolean; size: number; csize: number; method: number; flags: number; off: number; crc: number; time: number; modified?: number; aes?: { bits: 128 | 192 | 256; method: number } }

export function zipDirectory(b: Buffer, max = 5001): ZipEntry[] {
  let e = -1
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) if (b.readUInt32LE(i) === 0x06054b50) { e = i; break }
  if (e < 0) throw new Error("That file isn't a valid zip package")
  const n = Math.min(b.readUInt16LE(e + 10), max), out: ZipEntry[] = []
  let p = b.readUInt32LE(e + 16)
  for (let i = 0; i < n; i++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) throw new Error("That file isn't a valid zip package")
    const nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32)
    const name = b.toString('utf8', p + 46, p + 46 + nl), flags = b.readUInt16LE(p + 8), time = b.readUInt16LE(p + 12), date = b.readUInt16LE(p + 14)
    const ent: ZipEntry = { name: name.replace(/\/$/, ''), dir: name.endsWith('/'), size: b.readUInt32LE(p + 24), csize: b.readUInt32LE(p + 20), method: b.readUInt16LE(p + 10), flags, off: b.readUInt32LE(p + 42), crc: b.readUInt32LE(p + 16), time,
      modified: date ? new Date(((date >> 9) & 127) + 1980, ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime() : undefined }
    for (let x = p + 46 + nl; x + 4 <= p + 46 + nl + xl;) { // extra fields: 0x9901 marks WinZip AES
      const id = b.readUInt16LE(x), len = b.readUInt16LE(x + 2)
      if (id === 0x9901 && len >= 7) ent.aes = { bits: ({ 1: 128, 2: 192, 3: 256 } as const)[b[x + 8] as 1 | 2 | 3] ?? 256, method: b.readUInt16LE(x + 9) }
      x += 4 + len
    }
    out.push(ent)
    p += 46 + nl + xl + cl
  }
  return out
}
export const zipIsEncrypted = (b: Buffer): boolean => { try { return zipDirectory(b).some((x) => x.flags & 1) } catch { return false } }

const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0 } return t })()
const crcStep = (crc: number, byte: number) => (CRC[(crc ^ byte) & 0xff]! ^ (crc >>> 8)) >>> 0

function zipCryptoDecrypt(data: Buffer, password: Buffer, check: number[]): Buffer {
  const k = [0x12345678, 0x23456789, 0x34567890]
  const update = (c: number) => { k[0] = crcStep(k[0]!, c); k[1] = (Math.imul((k[1]! + (k[0]! & 0xff)) >>> 0, 134775813) + 1) >>> 0; k[2] = crcStep(k[2]!, k[1]! >>> 24) }
  const next = () => { const t = (k[2]! | 2) & 0xffff; return (Math.imul(t, t ^ 1) >>> 8) & 0xff }
  for (const c of password) update(c)
  const out = Buffer.alloc(data.length)
  for (let i = 0; i < data.length; i++) { const p = data[i]! ^ next(); update(p); out[i] = p }
  if (!check.includes(out[11]!)) throw new PasswordError(true)
  return out.subarray(12)
}

function aesDecrypt(data: Buffer, password: Buffer, bits: number): Buffer {
  const klen = bits / 8, slen = klen / 2
  if (data.length < slen + 12) throw new PasswordError(true)
  const salt = data.subarray(0, slen), pv = data.subarray(slen, slen + 2), body = data.subarray(slen + 2, data.length - 10), mac = data.subarray(data.length - 10)
  const dk = crypto.pbkdf2Sync(password, salt, 1000, 2 * klen + 2, 'sha1')
  if (!dk.subarray(2 * klen).equals(pv)) throw new PasswordError(true)
  if (!crypto.createHmac('sha1', dk.subarray(klen, 2 * klen)).update(body).digest().subarray(0, 10).equals(mac)) throw new PasswordError(true)
  const ecb = crypto.createCipheriv(`aes-${bits}-ecb`, dk.subarray(0, klen), null)
  ecb.setAutoPadding(false)
  const out = Buffer.alloc(body.length), ctr = Buffer.alloc(16) // WinZip counts little-endian from 1
  for (let i = 0, n = 1; i < body.length; i += 16, n++) {
    ctr.writeUInt32LE(n, 0)
    const ks = ecb.update(ctr)
    for (let j = 0; j < 16 && i + j < body.length; j++) out[i + j] = body[i + j]! ^ ks[j]!
  }
  return out
}

/** One entry's bytes. Throws PasswordError for a missing or wrong password. `limit` stops an entry that inflates past what its header said. */
export function zipRead(b: Buffer, e: ZipEntry, password: string | undefined, limit: number): Buffer {
  if (b.readUInt32LE(e.off) !== 0x04034b50) throw new Error('Damaged zip entry')
  const start = e.off + 30 + b.readUInt16LE(e.off + 26) + b.readUInt16LE(e.off + 28)
  let data = b.subarray(start, start + e.csize), method = e.method
  if (e.flags & 1) {
    if (password === undefined) throw new PasswordError(false)
    const pw = Buffer.from(password, 'utf8')
    if (e.aes) { data = aesDecrypt(data, pw, e.aes.bits); method = e.aes.method }
    else data = zipCryptoDecrypt(data, pw, [e.crc >>> 24, e.time >>> 8])
  }
  const out = method === 0 ? data : method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: Math.min(limit, Math.max(e.size, 1)) }) : (() => { throw new Error('Unsupported zip compression') })()
  if (out.length > limit) throw new Error('That entry is larger than it may be here') // a stored entry carries no inflate cap of its own
  if (!e.aes && (e.flags & 1) && zlib.crc32(out) !== e.crc) throw new PasswordError(true)
  return out
}

/**
 * Named reads from a zip package (an EPUB, an OpenDocument file, any archive) with no JSZip: the central directory gives names and sizes, and every read
 * is capped twice, by what the entry's header says and by `cap` while inflating, so a header that lies cannot make the server inflate a bomb. A zip lists at most `max` entries.
 */
export function zipReader(b: Buffer, max = 20_000) {
  const m = new Map(zipDirectory(b, max).filter((e) => !e.dir).map((e) => [e.name, e] as const))
  return {
    has: (name: string): boolean => m.has(name),
    /** The entry's bytes, undefined when it is not there; throws when it is larger than `cap` or inflates past it. */
    read: (name: string, cap: number, password?: string): Buffer | undefined => {
      const e = m.get(name)
      if (!e) return undefined
      if (e.size > cap) throw new Error('That entry is larger than it may be here')
      return zipRead(b, e, password, cap)
    },
  }
}
export type ZipFiles = ReturnType<typeof zipReader>
