import crypto from 'node:crypto'
import zlib from 'node:zlib'
import * as XLSX from 'xlsx'
import { zipReader } from './zipcrypt.js'

/** A password was needed (`incorrect` false) or did not fit (`incorrect` true). The routes turn this into a 401 the viewer answers with its Unlock form. */
export class PasswordError extends Error {
  constructor(public incorrect: boolean) { super(incorrect ? 'Incorrect password. Try again.' : 'This file requires a password.') }
}

// ---- Office (OOXML in an OLE container) and OpenDocument decryption, ported by behaviour from T3 Code's previews, on Node's crypto. ----

export type Protection = 'pdf' | 'zip' | 'office' | 'odf'
const MAX_SPINS = 1_000_000
/** The most an OpenDocument manifest or content.xml may inflate to. */
const ODF_XML = 16 * 1024 * 1024
function bad(): never { throw new Error("That file isn't a readable protected document") }
function unsupported(): never { throw new Error('This kind of encryption is not supported') }

const cfbStreams = (b: Buffer): { info: Buffer; pkg: Buffer } | undefined => {
  if (b.length < 8 || b.readUInt32BE(0) !== 0xd0cf11e0) return undefined
  try {
    const cfb = (XLSX as unknown as { CFB: { read(b: Buffer, o: { type: string }): unknown; find(c: unknown, p: string): { content?: Uint8Array } | null } }).CFB
    const c = cfb.read(b, { type: 'buffer' })
    const info = cfb.find(c, 'EncryptionInfo')?.content, pkg = cfb.find(c, 'EncryptedPackage')?.content
    return info && pkg ? { info: Buffer.from(info), pkg: Buffer.from(pkg) } : undefined
  } catch { return undefined }
}

/** What protects these bytes, judged from their own structure: an encrypted PDF, zip or OpenDocument package, or an OLE-wrapped Office file. */
export async function protectionOf(b: Buffer, name: string): Promise<Protection | undefined> {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  if (ext === 'pdf') return b.subarray(Math.max(0, b.length - 4096)).includes('/Encrypt') || b.subarray(0, 8192).includes('/Encrypt') ? 'pdf' : undefined
  if (b.readUInt32BE(0) === 0xd0cf11e0) return ['docx', 'xlsx', 'pptx'].includes(ext) && cfbStreams(b) ? 'office' : undefined
  if (b.readUInt32BE(0) !== 0x504b0304) return undefined
  const { zipIsEncrypted } = await import('./zipcrypt.js')
  if (['odt', 'ods', 'odp'].includes(ext)) {
    try { const m = zipReader(b).read('META-INF/manifest.xml', ODF_XML)?.toString('utf8'); return m && /encryption-data/.test(m) ? 'odf' : undefined } catch { return undefined }
  }
  return ['zip', 'jar'].includes(ext) && zipIsEncrypted(b) ? 'zip' : undefined
}

const attrs = (tag: string): Record<string, string> => Object.fromEntries([...tag.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)].map((m) => [m[1]!.replace(/^.*:/, ''), m[2]!]))
const hashName = (a: string | undefined) => ({ SHA1: 'sha1', SHA256: 'sha256', SHA384: 'sha384', SHA512: 'sha512' } as Record<string, string>)[a ?? ''] ?? unsupported()
const u32 = (n: number) => { const x = Buffer.alloc(4); x.writeUInt32LE(n); return x }
const pad = (b: Buffer, n: number) => Buffer.concat([b, Buffer.alloc(Math.max(0, n - b.length), 0x36)]).subarray(0, n)
const dec = (bits: number, key: Buffer, iv: Buffer, data: Buffer, mode: 'cbc' | 'ecb' = 'cbc') => {
  const d = crypto.createDecipheriv(`aes-${bits}-${mode}`, key, mode === 'ecb' ? null : iv)
  d.setAutoPadding(false)
  return Buffer.concat([d.update(data), d.final()])
}
const spin = (hash: string, salt: Buffer, pw: string, spins: number) => {
  let h = crypto.createHash(hash).update(salt).update(Buffer.from(pw, 'utf16le')).digest()
  for (let i = 0; i < spins; i++) h = crypto.createHash(hash).update(u32(i)).update(h).digest()
  return h
}

/** The decrypted OOXML package (a zip) of a password-protected docx, xlsx or pptx. Agile (Office 2010+) and standard (2007) encryption. */
export function decryptOffice(b: Buffer, password: string | undefined): Buffer {
  const s = cfbStreams(b) ?? bad()
  const size = Number(s.pkg.readBigUInt64LE(0))
  if (size < 22 || Math.ceil(size / 16) * 16 !== s.pkg.length - 8) bad()
  const major = s.info.readUInt16LE(0), minor = s.info.readUInt16LE(2)
  if (password === undefined) { if ((major === 4 && minor === 4) || ((major === 2 || major === 3 || major === 4) && minor === 2)) throw new PasswordError(false); unsupported() }
  if (major === 4 && minor === 4) return agile(s.info, s.pkg, size, password)
  if ((major === 2 || major === 3 || major === 4) && minor === 2) return standard(s.info, s.pkg, size, password)
  return unsupported()
}

function agile(info: Buffer, pkg: Buffer, size: number, password: string): Buffer {
  const xml = info.subarray(8).toString('utf8')
  const data = attrs(/<keyData\b[^>]*>/.exec(xml)?.[0] ?? bad()), key = attrs(/<(?:\w+:)?encryptedKey\b[^>]*>/.exec(xml)?.[0] ?? unsupported())
  const integrity = /<dataIntegrity\b[^>]*>/.exec(xml)?.[0]
  const check = (a: Record<string, string>) => {
    const keyBytes = Number(a.keyBits) / 8
    if (a.cipherAlgorithm !== 'AES' || a.cipherChaining !== 'ChainingModeCBC' || Number(a.blockSize) !== 16 || ![16, 24, 32].includes(keyBytes)) unsupported()
    const salt = Buffer.from(a.saltValue ?? '', 'base64')
    if (salt.length !== Number(a.saltSize) || !salt.length || salt.length > 64) bad()
    return { hash: hashName(a.hashAlgorithm), keyBytes, salt }
  }
  const dp = check(data), kp = check(key), spins = Number(key.spinCount)
  if (!Number.isSafeInteger(spins) || spins < 0 || spins > MAX_SPINS) unsupported()
  const secret = spin(kp.hash, kp.salt, password, spins)
  const unwrap = (v: string | undefined, block: number[]) => dec(kp.keyBytes * 8, pad(crypto.createHash(kp.hash).update(secret).update(Buffer.from(block)).digest(), kp.keyBytes), pad(kp.salt, 16), Buffer.from(v ?? '', 'base64'))
  const verifier = unwrap(key.encryptedVerifierHashInput, [0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79])
  const expected = unwrap(key.encryptedVerifierHashValue, [0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e])
  const actual = crypto.createHash(kp.hash).update(verifier.subarray(0, kp.salt.length)).digest()
  if (!actual.equals(expected.subarray(0, actual.length))) throw new PasswordError(true)
  const dataKey = unwrap(key.encryptedKeyValue, [0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6]).subarray(0, dp.keyBytes)
  const iv = (block: Buffer) => crypto.createHash(dp.hash).update(dp.salt).update(block).digest().subarray(0, 16)
  const decrypt = (block: Buffer, v: Buffer) => dec(dp.keyBytes * 8, dataKey, iv(block), v)
  if (integrity) {
    const ia = attrs(integrity), dsz = crypto.createHash(dp.hash).digest().length
    const hmacKey = decrypt(Buffer.from([0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6]), Buffer.from(ia.encryptedHmacKey ?? '', 'base64'))
    const digest = decrypt(Buffer.from([0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33]), Buffer.from(ia.encryptedHmacValue ?? '', 'base64'))
    if (!crypto.createHmac(dp.hash, hmacKey.subarray(0, dsz)).update(pkg).digest().equals(digest.subarray(0, dsz))) bad()
  }
  const out = Buffer.alloc(size)
  for (let off = 0; off < size; off += 4096) {
    const len = Math.min(size - off, 4096)
    decrypt(u32(off / 4096), pkg.subarray(8 + off, 8 + off + Math.ceil(len / 16) * 16)).copy(out, off, 0, len)
  }
  return out
}

function standard(info: Buffer, pkg: Buffer, size: number, password: string): Buffer {
  if (info.length < 44) bad()
  const vo = 12 + info.readUInt32LE(8), bits = info.readUInt32LE(28)
  if (![128, 192, 256].includes(bits) || info.readUInt32LE(20) !== 0x660e + (bits - 128) / 64 || info.readUInt32LE(24) !== 0x8004) unsupported()
  if (vo < 44 || vo + 72 > info.length || info.readUInt32LE(vo) !== 16 || info.readUInt32LE(vo + 36) !== 20) bad()
  const salt = info.subarray(vo + 4, vo + 20), h = crypto.createHash('sha1').update(spin('sha1', salt, password, 50_000)).update(u32(0)).digest()
  const key = Buffer.concat([0x36, 0x5c].map((x) => { const blk = Buffer.alloc(64, x); h.forEach((v, i) => { blk[i] = v ^ x }); return crypto.createHash('sha1').update(blk).digest() })).subarray(0, bits / 8)
  const verifier = dec(bits, key, Buffer.alloc(0), info.subarray(vo + 20, vo + 36), 'ecb'), digest = dec(bits, key, Buffer.alloc(0), info.subarray(vo + 40, vo + 72), 'ecb')
  if (!crypto.createHash('sha1').update(verifier).digest().equals(digest.subarray(0, 20))) throw new PasswordError(true)
  return dec(bits, key, Buffer.alloc(0), pkg.subarray(8), 'ecb').subarray(0, size)
}

const xmlText = (x: string) => x.replace(/<text:(?:tab|s)\s*\/>/g, ' ').replace(/<text:line-break\s*\/>|<\/text:p>|<\/text:h>|<\/table:table-row>|<\/draw:page>/g, '\n').replace(/<\/table:table-cell>/g, '\t')
  .replace(/<[^>]+>/g, '').replace(/&(lt|gt|quot|apos|amp);/g, (_, e: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[e]!).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()

/** The text of a password-protected OpenDocument file (ODF 1.2 AES-CBC with PBKDF2). Encrypted parts are inflated against the size their manifest names. */
export async function unlockOdf(b: Buffer, password: string | undefined): Promise<string> {
  const zip = zipReader(b)
  const man = zip.read('META-INF/manifest.xml', ODF_XML)?.toString('utf8') ?? bad()
  const parts = [...man.matchAll(/<manifest:file-entry\b([^>]*)>([\s\S]*?)<\/manifest:file-entry>/g)].flatMap((m) => {
    const enc = /<manifest:encryption-data\b[^>]*>[\s\S]*?<\/manifest:encryption-data>/.exec(m[2]!)?.[0]
    if (!enc) return []
    const e = attrs(m[1]!), alg = attrs(/<manifest:algorithm\b[^>]*>/.exec(enc)?.[0] ?? ''), kd = attrs(/<manifest:key-derivation\b[^>]*>/.exec(enc)?.[0] ?? ''), sk = attrs(/<manifest:start-key-generation\b[^>]*>/.exec(enc)?.[0] ?? '')
    const bits = Number(/aes(128|192|256)-cbc$/.exec(alg['algorithm-name'] ?? '')?.[1])
    const top = attrs(/<manifest:encryption-data\b[^>]*>/.exec(enc)![0])
    if (!bits || !/pbkdf2$/i.test(kd['key-derivation-name'] ?? '') || (sk['start-key-generation-name'] && !/sha(1|256)$/i.test(sk['start-key-generation-name']))) return unsupported()
    if (!/sha(1|256)-1k$|SHA1\/1K$/i.test(top['checksum-type'] ?? '')) return unsupported()
    return [{ path: e['full-path']!, size: Number(e.size), iter: Number(kd['iteration-count']), bits, iv: Buffer.from(alg['initialisation-vector'] ?? '', 'base64'), salt: Buffer.from(kd.salt ?? '', 'base64'), sum: Buffer.from(top.checksum ?? '', 'base64'),
      start: /sha256$/i.test(sk['start-key-generation-name'] ?? '') ? 'sha256' : 'sha1', check: /sha256-1k$/i.test(top['checksum-type'] ?? '') ? 'sha256' : 'sha1' }]
  })
  if (!parts.length) return xmlText(zip.read('content.xml', ODF_XML)?.toString('utf8') ?? bad())
  if (parts.some((p) => p.path === 'encrypted-package')) unsupported()
  if (password === undefined) throw new PasswordError(false)
  const pw = Buffer.from(password, 'utf8')
  let content = ''
  for (const p of parts) {
    if (!Number.isSafeInteger(p.iter) || p.iter < 1 || p.iter > MAX_SPINS || p.size > 16 * 1024 * 1024) bad()
    const enc = zip.read(p.path, ODF_XML) // stored bytes (the encrypted part), capped by the zip's own header and while read
    if (!enc || enc.length % 16 || p.iv.length !== 16) bad()
    const key = crypto.pbkdf2Sync(crypto.createHash(p.start).update(pw).digest(), p.salt, p.iter, p.bits / 8, 'sha1')
    const plain = dec(p.bits, key, p.iv, enc!), padn = plain.at(-1)!
    const comp = plain.subarray(0, plain.length - padn)
    if (padn < 1 || padn > 16 || !crypto.createHash(p.check).update(comp.subarray(0, 1024)).digest().equals(p.sum)) throw new PasswordError(true)
    if (p.path === 'content.xml') content = zlib.inflateRawSync(comp, { maxOutputLength: p.size + 1 }).toString('utf8')
  }
  return xmlText(content || zip.read('content.xml', ODF_XML)?.toString('utf8') || '')
}
