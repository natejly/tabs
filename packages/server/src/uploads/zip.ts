import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { ExtractError } from './errors.js'

const TABLE = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
export const crc32 = (b: Buffer): number => {
  let c = 0xffffffff
  for (const x of b) c = TABLE[(c ^ x) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Entry name: forward slashes, no leading slash, no `..`. */
const entryName = (n: string): string => n.replace(/\\/g, '/').split('/').filter((s) => s && s !== '.' && s !== '..').join('/') || 'file'

/** A plain zip (deflate, UTF-8 names, no zip64: callers stay far below 4 GB). Entries are deflated as they are added, so the originals need not be kept. */
export function zipBuilder(now = new Date()) {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const date = ((Math.max(now.getFullYear(), 1980) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  const parts: Buffer[] = [], central: Buffer[] = []
  let offset = 0, count = 0
  return {
    add(entry: string, data: Buffer): void {
      const name = Buffer.from(entryName(entry))
      const packed = deflateRawSync(data)
      const [method, body] = packed.length < data.length ? [8, packed] : [0, data]
      const crc = crc32(data)
      const head = Buffer.alloc(30)
      head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(method, 8)
      head.writeUInt16LE(time, 10); head.writeUInt16LE(date, 12); head.writeUInt32LE(crc, 14)
      head.writeUInt32LE(body.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(name.length, 26)
      const dir = Buffer.alloc(46)
      dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x0800, 8); dir.writeUInt16LE(method, 10)
      dir.writeUInt16LE(time, 12); dir.writeUInt16LE(date, 14); dir.writeUInt32LE(crc, 16)
      dir.writeUInt32LE(body.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(name.length, 28); dir.writeUInt32LE(offset, 42)
      // an incompressible entry's body is the caller's buffer; copy it so that buffer can go
      parts.push(head, name, body === data ? Buffer.from(data) : body)
      central.push(dir, name)
      offset += head.length + name.length + body.length
      count++
    },
    finish(): Buffer {
      const cd = Buffer.concat(central)
      const end = Buffer.alloc(22)
      end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10)
      end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
      return Buffer.concat([...parts, cd, end])
    },
  }
}

export function zipFiles(entries: { name: string; data: Buffer }[], now = new Date()): Buffer {
  const z = zipBuilder(now)
  for (const e of entries) z.add(e.name, e.data)
  return z.finish()
}

/**
 * Zip reader for office packages: central directory -> lazy entries. Inflation is capped by the REAL output (maxOutputLength), never the declared size.
 * Names with `..`, absolute paths or backslashes are skipped (nothing is ever written to disk, but they are not followed either). Encrypted, zip64 and exotic methods are 'corrupt'.
 */
export function readZip(b: Buffer, { maxEntryBytes, maxTotalBytes }: { maxEntryBytes: number; maxTotalBytes: number }): { names: string[]; read(name: string): Buffer | undefined } {
  const bad = () => new ExtractError('corrupt', "Couldn't read that file: its zip package is damaged")
  let e = -1
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) if (b.readUInt32LE(i) === 0x06054b50) { e = i; break }
  if (e < 0) throw bad()
  const heads = new Map<string, { flags: number; method: number; csize: number; off: number }>()
  let p = b.readUInt32LE(e + 16)
  for (let i = 0, n = b.readUInt16LE(e + 10); i < n; i++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) throw bad()
    const len = b.readUInt16LE(p + 28), name = b.toString('utf8', p + 46, p + 46 + len)
    if (!/(^|\/)\.\.(\/|$)|^\/|\\/.test(name)) heads.set(name, { flags: b.readUInt16LE(p + 8), method: b.readUInt16LE(p + 10), csize: b.readUInt32LE(p + 20), off: b.readUInt32LE(p + 42) })
    p += 46 + len + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32)
  }
  let used = 0
  return {
    names: [...heads.keys()],
    read(name) {
      const h = heads.get(name)
      if (!h) return undefined
      if (h.flags & 1 || h.off + 30 > b.length || b.readUInt32LE(h.off) !== 0x04034b50) throw bad()
      const start = h.off + 30 + b.readUInt16LE(h.off + 26) + b.readUInt16LE(h.off + 28)
      if (start + h.csize > b.length) throw bad()
      const raw = b.subarray(start, start + h.csize)
      let out: Buffer
      if (h.method === 0) out = raw
      else if (h.method === 8) {
        try { out = inflateRawSync(raw, { maxOutputLength: Math.min(maxEntryBytes, maxTotalBytes - used) }) } catch (x) {
          throw (x as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' ? new ExtractError('limit', 'That file is too large to read here') : bad()
        }
      } else throw bad()
      if (out.length > maxEntryBytes || (used += out.length) > maxTotalBytes) throw new ExtractError('limit', 'That file is too large to read here')
      return out
    },
  }
}
