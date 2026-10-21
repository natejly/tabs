import { deflateRawSync } from 'node:zlib'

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
