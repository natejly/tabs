import fs from 'node:fs'
import zlib from 'node:zlib'

/**
 * Read-only look inside a macOS disk image: UDIF container (raw, zlib and ADC chunks), HFS+ and HFS+ with journal volumes. APFS volumes and bzip2 or LZFSE chunks
 * are named as unsupported rather than guessed at. Bytes are read in ranges, so a large image is never held whole; every size read from the file is bounded first.
 */
export interface ByteSource { size: number; read(at: number, len: number): Buffer }
export const bufferSource = (b: Buffer): ByteSource => ({ size: b.length, read: (at, len) => b.subarray(at, at + len) })
export function fileSource(path: string): ByteSource {
  const size = fs.statSync(path).size
  return { size, read(at, len) { const fd = fs.openSync(path, 'r'); try { const out = Buffer.alloc(len); const n = fs.readSync(fd, out, 0, len, at); return out.subarray(0, n) } finally { fs.closeSync(fd) } } }
}

const SECTOR = 512, MAX_CHUNK = 64 * 1024 * 1024, MAX_CATALOG = 128 * 1024 * 1024, MAX_PLIST = 16 * 1024 * 1024, MAX_ENTRIES = 100_000, CACHE = 96 * 1024 * 1024
const damaged = () => new Error('This disk image is damaged')
const u64 = (b: Buffer, at: number) => { const v = b.readBigUInt64BE(at); if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw damaged(); return Number(v) }
const need = (b: Buffer, n: number) => { if (b.length < n) throw damaged(); return b }

interface Chunk { type: number; start: number; length: number; at: number; clen: number }
interface Partition { name: string; chunks: Chunk[] }

function adc(input: Buffer, outLen: number): Buffer {
  const out = Buffer.alloc(outLen)
  let r = 0, w = 0
  while (r < input.length && w < outLen) {
    const c = input[r]!
    if (c & 0x80) {
      const n = (c & 0x7f) + 1
      if (r + 1 + n > input.length || w + n > outLen) throw damaged()
      input.copy(out, w, r + 1, r + 1 + n); r += n + 1; w += n; continue
    }
    let n: number, d: number
    if (c & 0x40) { if (r + 2 >= input.length) throw damaged(); n = (c & 0x3f) + 4; d = ((input[r + 1]! << 8) | input[r + 2]!) + 1; r += 3 }
    else { if (r + 1 >= input.length) throw damaged(); n = ((c & 0x3c) >> 2) + 3; d = (((c & 3) << 8) | input[r + 1]!) + 1; r += 2 }
    if (d > w || w + n > outLen) throw damaged()
    for (let i = 0; i < n; i++) out[w + i] = out[w - d + i]!
    w += n
  }
  if (w !== outLen) throw damaged()
  return out
}

function blockTable(name: string, t: Buffer, fork: number): Partition {
  if (t.length < 204 || t.toString('latin1', 0, 4) !== 'mish') throw damaged()
  const base = u64(t, 24), count = t.readUInt32BE(200)
  if (204 + count * 40 > t.length) throw damaged()
  const chunks: Chunk[] = []
  for (let i = 0; i < count; i++) {
    const p = 204 + i * 40, type = t.readUInt32BE(p)
    if (type === 0x7ffffffe) continue
    if (type === 0xffffffff) break
    const length = u64(t, p + 16) * SECTOR
    if (!length) continue
    if (length > MAX_CHUNK && type !== 0 && type !== 2) throw damaged()
    chunks.push({ type, start: u64(t, p + 8) * SECTOR, length, at: fork + base + u64(t, p + 24), clen: u64(t, p + 32) })
  }
  chunks.sort((a, b) => a.start - b.start)
  for (let i = 1; i < chunks.length; i++) if (chunks[i]!.start < chunks[i - 1]!.start + chunks[i - 1]!.length) throw damaged() // overlap: one read could inflate the same range many times
  return { name, chunks }
}

class Disk {
  private cache = new Map<Chunk, Buffer>()
  private cached = 0
  size: number
  constructor(private src: ByteSource, private part: Partition) { const l = part.chunks.at(-1); this.size = l ? l.start + l.length : 0 }
  read(off: number, len: number): Buffer {
    if (off < 0 || len < 0 || off + len > this.size) throw damaged()
    const out = Buffer.alloc(len), end = off + len
    for (const c of this.part.chunks) {
      if (c.start + c.length <= off) continue
      if (c.start >= end) break
      if (c.type === 0 || c.type === 2) continue
      const data = this.chunk(c), from = Math.max(off, c.start), to = Math.min(end, c.start + c.length)
      data.copy(out, from - off, from - c.start, to - c.start)
    }
    return out
  }
  private chunk(c: Chunk): Buffer {
    const hit = this.cache.get(c)
    if (hit) return hit
    if (c.type !== 1 && c.type !== 0x80000005 && c.type !== 0x80000004) throw new Error('This disk image uses a compression Tabs cannot read (bzip2 or LZFSE)')
    const raw = this.src.read(c.at, c.clen)
    if (raw.length !== c.clen) throw damaged()
    let out: Buffer
    if (c.type === 1) { if (raw.length !== c.length) throw damaged(); out = Buffer.from(raw) }
    else if (c.type === 0x80000004) out = adc(raw, c.length)
    else { try { out = zlib.inflateSync(raw, { maxOutputLength: c.length }) } catch { throw damaged() } if (out.length !== c.length) throw damaged() }
    this.cache.set(c, out); this.cached += out.length
    for (const [k, v] of this.cache) { if (this.cached <= CACHE) break; if (k !== c) { this.cache.delete(k); this.cached -= v.length } }
    return out
  }
}

interface Extent { start: number; count: number }
interface Fork { size: number; blocks: number; extents: Extent[] }
function parseFork(b: Buffer, at: number): Fork {
  const extents: Extent[] = []
  for (let i = 0; i < 8; i++) { const count = b.readUInt32BE(at + 20 + i * 8); if (!count) break; extents.push({ start: b.readUInt32BE(at + 16 + i * 8), count }) }
  return { size: u64(b, at), blocks: b.readUInt32BE(at + 12), extents }
}
const hfsDate = (s: number) => (s === 0 ? undefined : (s - 2_082_844_800) * 1000)
const utf16 = (b: Buffer, at: number, n: number) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(b.readUInt16BE(at + i * 2)); return s }
const PRIVATE_FILES = '\0\0\0\0HFS+ Private Data'
const HIDDEN = new Set([PRIVATE_FILES, '.HFS+ Private Directory Data\r', '.journal', '.journal_info_block'])

class Hfs {
  overflow = new Map<string, Extent[]>()
  constructor(private disk: Disk, private bs: number) {}
  forkBytes(id: number, f: Fork, len = f.size): Buffer {
    const out = Buffer.alloc(len)
    let w = 0
    const ex = [...f.extents]
    if (ex.reduce((s, e) => s + e.count, 0) < f.blocks) ex.push(...(this.overflow.get(`${id}:0`) ?? []))
    for (const e of ex) {
      if (w >= len) break
      const take = Math.min(e.count * this.bs, len - w)
      this.disk.read(e.start * this.bs, take).copy(out, w); w += take
    }
    if (w < len) throw damaged()
    return out
  }
  leaves(f: Fork, id: number, visit: (node: Buffer, off: number) => void): void {
    if (f.size > MAX_CATALOG) throw new Error('This disk image has too large a catalog to list')
    const tree = this.forkBytes(id, f), nodeSize = need(tree, 40).readUInt16BE(32)
    if (nodeSize < 512 || nodeSize > 32768 || tree.length < nodeSize) throw damaged()
    const total = Math.min(tree.readUInt32BE(36), Math.floor(tree.length / nodeSize)), seen = new Set<number>()
    for (let next = tree.readUInt32BE(24); next;) {
      if (seen.has(next) || next >= total) throw damaged()
      seen.add(next)
      const node = tree.subarray(next * nodeSize, (next + 1) * nodeSize), n = node.readUInt16BE(10)
      if (node.readInt8(8) !== -1) throw damaged()
      for (let i = 0; i < n; i++) {
        const off = node.readUInt16BE(nodeSize - 2 * (i + 1))
        if (off < 14 || off >= nodeSize - 2 * n) throw damaged()
        visit(node, off)
      }
      next = node.readUInt32BE(0)
    }
  }
}

export interface DiskListing { volume: string; entries: { name: string; size: number; dir: boolean; modified?: number }[]; read(path: string, limit: number): Buffer }

function openVolume(disk: Disk): { hfs: Hfs; catalog: Fork } | undefined {
  const h = disk.read(1024, 512), sig = h.toString('latin1', 0, 2)
  if (sig !== 'H+' && sig !== 'HX') return undefined
  const bs = h.readUInt32BE(40)
  if (bs < 512 || bs > 1 << 20 || (bs & (bs - 1)) !== 0) throw damaged()
  const hfs = new Hfs(disk, bs), ext = parseFork(h, 192)
  let n = 0
  if (ext.size > 0) hfs.leaves(ext, 3, (node, off) => {
    if (node.readUInt16BE(off) !== 10) return
    const key = `${node.readUInt32BE(off + 4)}:${node[off + 2]}`, list = hfs.overflow.get(key) ?? []
    for (let i = 0; i < 8; i++) { const c = node.readUInt32BE(off + 12 + i * 8 + 4); if (!c) break; if (++n > 100_000) throw damaged(); list.push({ start: node.readUInt32BE(off + 12 + i * 8), count: c }) }
    hfs.overflow.set(key, list)
  })
  return { hfs, catalog: parseFork(h, 272) }
}

function catalog(hfs: Hfs, cat: Fork): DiskListing | null {
  const folders = new Map<number, { parent: number; name: string; modified?: number }>()
  const files: { parent: number; name: string; id: number; modified?: number; compressed: boolean; link: number; type: string; creator: string; fork: Fork }[] = []
  let volume = '', records = 0
  hfs.leaves(cat, 4, (node, off) => {
    if (++records > MAX_ENTRIES * 2) throw new Error('This disk image has too many files to list')
    const keyLen = node.readUInt16BE(off), parent = node.readUInt32BE(off + 2), nl = node.readUInt16BE(off + 6)
    if (keyLen < 6 || 8 + nl * 2 > keyLen + 2) throw damaged()
    const name = utf16(node, off + 8, nl).normalize('NFC'), d = off + 2 + keyLen
    if (d + 2 > node.length) throw damaged()
    const type = node.readInt16BE(d)
    if (type === 1) {
      if (d + 88 > node.length) throw damaged()
      const id = node.readUInt32BE(d + 8)
      if (id === 2) volume = name
      folders.set(id, { parent, name, modified: hfsDate(node.readUInt32BE(d + 16)) })
    } else if (type === 2) {
      if (d + 248 > node.length) throw damaged()
      files.push({ parent, name, id: node.readUInt32BE(d + 8), modified: hfsDate(node.readUInt32BE(d + 16)), compressed: (node[d + 41]! & 0x20) !== 0, link: node.readUInt32BE(d + 44),
        type: node.toString('latin1', d + 48, d + 52), creator: node.toString('latin1', d + 52, d + 56), fork: parseFork(node, d + 88) })
    }
  })
  const hidden = new Set<number>()
  for (const [id, f] of folders) if (f.parent === 2 && HIDDEN.has(f.name)) hidden.add(id)
  const paths = new Map<number, string | null>([[2, '']])
  const pathOf = (id: number, depth = 0): string | null => {
    const known = paths.get(id)
    if (known !== undefined) return known
    const f = folders.get(id)
    if (!f || depth > 512 || hidden.has(id)) { paths.set(id, null); return null }
    const up = pathOf(f.parent, depth + 1), joined = up === null ? null : up ? `${up}/${f.name}` : f.name
    const p = joined !== null && joined.length <= 4096 ? joined : null
    paths.set(id, p); return p
  }
  const priv = [...folders].find(([, f]) => f.parent === 2 && f.name === PRIVATE_FILES)?.[0]
  const inodes = new Map(files.filter((f) => f.parent === priv && f.name.startsWith('iNode')).map((f) => [f.name, f] as const))
  const entries: DiskListing['entries'] = [], content = new Map<string, (typeof files)[number]>()
  for (const [id, f] of folders) { if (id === 2) continue; const p = pathOf(id); if (p) entries.push({ name: p, size: 0, dir: true, modified: f.modified }) }
  for (const f of files) {
    const dir = pathOf(f.parent)
    if (dir === null || (f.parent === 2 && HIDDEN.has(f.name))) continue
    const p = dir ? `${dir}/${f.name}` : f.name, t = f.type === 'hlnk' && f.creator === 'hfs+' ? inodes.get(`iNode${f.link}`) ?? f : f
    content.set(p, t); entries.push({ name: p, size: t.fork.size, dir: false, modified: f.modified })
  }
  if (entries.length > MAX_ENTRIES) throw new Error('This disk image has too many files to list')
  if (!entries.length) return null
  return { volume, entries, read(path, limit) {
    const f = content.get(path)
    if (!f) throw new Error('No such entry')
    if (f.compressed) throw new Error('This file is compressed by macOS and cannot be opened here')
    if (f.fork.size > limit) throw new Error('Larger than the preview limit')
    return hfs.forkBytes(f.id, f.fork)
  } }
}

export function listDiskImage(src: ByteSource): DiskListing {
  if (src.size < 1024) throw new Error("That file isn't a readable disk image")
  const t = src.read(src.size - SECTOR, SECTOR)
  if (t.toString('latin1', 0, 4) !== 'koly') {
    if (['encrcdsa', 'cdsaencr'].includes(src.read(0, 8).toString('latin1'))) throw new Error('Encrypted disk images cannot be listed')
    throw new Error("That file isn't a readable disk image")
  }
  const po = u64(t, 216), pl = u64(t, 224)
  if (!pl) throw new Error("That file isn't a readable disk image")
  if (pl > MAX_PLIST) throw new Error('This disk image has too large a table to read')
  if (po + pl > src.size) throw damaged()
  const plist = src.read(po, pl).toString('utf8'), fork = u64(t, 24)
  const key = plist.indexOf('<key>blkx</key>'), start = plist.indexOf('<array>', key), end = plist.indexOf('</array>', start)
  if (key < 0 || start < 0 || end < 0) throw damaged()
  const parts: Partition[] = []
  for (let c = plist.indexOf('<dict>', start); c >= 0 && c < end;) {
    const close = plist.indexOf('</dict>', c)
    if (close < 0 || close > end) throw damaged()
    const dict = plist.slice(c + 6, close)
    c = plist.indexOf('<dict>', close)
    const data = /<key>Data<\/key>\s*<data>([^<]*)<\/data>/.exec(dict)?.[1]
    if (data === undefined) continue
    parts.push(blockTable(/<key>(?:CFName|Name)<\/key>\s*<string>([^<]*)<\/string>/.exec(dict)?.[1] ?? '', Buffer.from(data.replace(/\s+/g, ''), 'base64'), fork))
  }
  if (!parts.length) throw damaged()
  let apfs = false, empty = false, failure: unknown, catFail: unknown
  for (const p of parts) {
    const type = /\(([^():]+):\s*-?\d+\)\s*$/.exec(p.name)?.[1] ?? ''
    if (/Apple_APFS/i.test(type)) { apfs = true; continue }
    if (/\b(?:MBR|GPT|DDM)\b|Apple_Free|Apple_partition_map|Driver|Patches/i.test(type)) continue
    const disk = new Disk(src, p)
    if (disk.size < 1536) continue
    let v: ReturnType<typeof openVolume>
    try { v = openVolume(disk); if (!v && disk.read(0, 64).toString('latin1', 32, 36) === 'NXSB') apfs = true } catch (e) { failure ??= e; continue }
    if (!v) continue
    try { const l = catalog(v.hfs, v.catalog); if (l) return l; empty = true } catch (e) { catFail ??= e }
  }
  if (catFail) throw catFail
  if (empty) throw new Error('This disk image is empty')
  if (apfs) throw new Error('This disk image holds an APFS volume, which cannot be listed here')
  throw failure ?? new Error("That file isn't a readable disk image")
}
