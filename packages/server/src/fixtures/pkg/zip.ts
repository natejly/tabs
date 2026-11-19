import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const here = path.dirname(new URL(import.meta.url).pathname)
/** The good package as `{path: text}`. */
export function goodFolder(): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (rel: string) => {
    for (const e of fs.readdirSync(path.join(here, 'good', rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(r)
      else out[r] = fs.readFileSync(path.join(here, 'good', r), 'utf8')
    }
  }
  walk('')
  return out
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
export const crc32 = (b: Buffer): number => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

export interface ZipEntry {
  name: string
  data: Buffer | string
  /** unix mode incl. file type bits, e.g. 0o100644; default regular 0644 */
  mode?: number
  store?: boolean
  /** lie about the uncompressed size (and CRC stays real) */
  declaredSize?: number
  /** raw compressed bytes to use instead of compressing `data` */
  rawCompressed?: Buffer
}

/** A minimal zip writer for tests (deflate or store; honest or lying headers). */
export function makeZip(entries: ZipEntry[]): Buffer {
  const parts: Buffer[] = []
  const cd: Buffer[] = []
  let off = 0
  for (const e of entries) {
    const data = Buffer.from(e.data)
    const comp = e.rawCompressed ?? (e.store ? data : zlib.deflateRawSync(data))
    const name = Buffer.from(e.name)
    const method = e.store ? 0 : 8
    const crc = crc32(data)
    const usize = e.declaredSize ?? data.length
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(method, 8)
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(usize, 22); lh.writeUInt16LE(name.length, 26)
    parts.push(lh, name, comp)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | 20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(method, 10)
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(usize, 24); ch.writeUInt16LE(name.length, 28)
    ch.writeUInt32LE(((e.mode ?? 0o100644) << 16) >>> 0, 38); ch.writeUInt32LE(off, 42)
    cd.push(ch, name)
    off += lh.length + name.length + comp.length
  }
  const cdBuf = Buffer.concat(cd)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(off, 16)
  return Buffer.concat([...parts, cdBuf, end])
}

export const zipOf = (rec: Record<string, string>, extra: ZipEntry[] = []): Buffer => makeZip([...Object.entries(rec).map(([name, data]) => ({ name, data })), ...extra])
