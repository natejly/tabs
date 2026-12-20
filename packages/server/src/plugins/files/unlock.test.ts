import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { fileSource } from './dmg.js'
import { listDiskImage } from './dmg.js'
import { listArchive, readEntry } from './inspect.js'
import zlib from 'node:zlib'
import { decryptOffice, PasswordError, protectionOf, unlockOdf } from './unlock.js'

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }
const H = 'sha512'
/** A minimal agile-encrypted package, built the way Office does it, so the decryptor is checked against the format and not against itself. */
function encryptAgile(pkg: Buffer, password: string): Buffer {
  const ksalt = crypto.randomBytes(16), dsalt = crypto.randomBytes(16), dataKey = crypto.randomBytes(32), spins = 100
  let h = crypto.createHash(H).update(ksalt).update(Buffer.from(password, 'utf16le')).digest()
  for (let i = 0; i < spins; i++) h = crypto.createHash(H).update(u32(i)).update(h).digest()
  const wrap = (block: number[], plain: Buffer) => {
    const key = Buffer.concat([crypto.createHash(H).update(h).update(Buffer.from(block)).digest(), Buffer.alloc(32, 0x36)]).subarray(0, 32)
    const c = crypto.createCipheriv('aes-256-cbc', key, ksalt); c.setAutoPadding(false)
    return Buffer.concat([c.update(plain), c.final()]).toString('base64')
  }
  const verifier = crypto.randomBytes(16)
  const enc = (block: Buffer, v: Buffer) => { const c = crypto.createCipheriv('aes-256-cbc', dataKey, crypto.createHash(H).update(dsalt).update(block).digest().subarray(0, 16)); c.setAutoPadding(false); return Buffer.concat([c.update(v), c.final()]) }
  const parts: Buffer[] = []
  for (let off = 0; off < pkg.length; off += 4096) { const seg = pkg.subarray(off, off + 4096), padded = Buffer.concat([seg, Buffer.alloc((16 - (seg.length % 16)) % 16)]); parts.push(enc(u32(off / 4096), padded)) }
  const size = Buffer.alloc(8); size.writeBigUInt64LE(BigInt(pkg.length))
  const attrs = (salt: Buffer) => `saltSize="16" blockSize="16" keyBits="256" hashSize="64" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512" saltValue="${salt.toString('base64')}"`
  const xml = `<?xml version="1.0"?><encryption xmlns="http://schemas.microsoft.com/office/2006/encryption" xmlns:p="http://schemas.microsoft.com/office/2006/keyEncryptor/password"><keyData ${attrs(dsalt)}/><keyEncryptors><keyEncryptor><p:encryptedKey spinCount="${spins}" ${attrs(ksalt)} encryptedVerifierHashInput="${wrap([0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79], verifier)}" encryptedVerifierHashValue="${wrap([0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e], crypto.createHash(H).update(verifier).digest())}" encryptedKeyValue="${wrap([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6], dataKey)}"/></keyEncryptor></keyEncryptors></encryption>`
  const cfbApi = (XLSX as unknown as { CFB: { utils: { cfb_new(): unknown; cfb_add(c: unknown, p: string, d: Buffer): void }; write(c: unknown, o: { type: string }): Buffer } }).CFB
  const cfb = cfbApi.utils.cfb_new()
  cfbApi.utils.cfb_add(cfb, '/EncryptionInfo', Buffer.concat([Buffer.from([4, 0, 4, 0, 0x40, 0, 0, 0]), Buffer.from(xml)]))
  cfbApi.utils.cfb_add(cfb, '/EncryptedPackage', Buffer.concat([size, ...parts]))
  return Buffer.from(cfbApi.write(cfb, { type: 'buffer' }))
}

/** An ODF 1.2 package with content.xml encrypted (AES-256-CBC, PBKDF2-SHA1 over a SHA-256 start key), laid out as LibreOffice writes it. */
async function encryptOdf(text: string, password: string): Promise<Buffer> {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(16), iter = 100
  const content = `<office:document-content><text:p>${text}</text:p></office:document-content>`
  const comp = zlib.deflateRawSync(Buffer.from(content)), padn = 16 - (comp.length % 16)
  const key = crypto.pbkdf2Sync(crypto.createHash('sha256').update(password).digest(), salt, iter, 32, 'sha1')
  const c = crypto.createCipheriv('aes-256-cbc', key, iv); c.setAutoPadding(false)
  const enc = Buffer.concat([c.update(Buffer.concat([comp, Buffer.alloc(padn, padn)])), c.final()])
  const m = `<manifest:manifest><manifest:file-entry manifest:full-path="content.xml" manifest:size="${content.length}"><manifest:encryption-data manifest:checksum-type="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k" manifest:checksum="${crypto.createHash('sha256').update(comp.subarray(0, 1024)).digest('base64')}"><manifest:algorithm manifest:algorithm-name="http://www.w3.org/2001/04/xmlenc#aes256-cbc" manifest:initialisation-vector="${iv.toString('base64')}"/><manifest:key-derivation manifest:key-derivation-name="PBKDF2" manifest:iteration-count="${iter}" manifest:key-size="32" manifest:salt="${salt.toString('base64')}"/><manifest:start-key-generation manifest:start-key-generation-name="http://www.w3.org/2001/04/xmlenc#sha256" manifest:key-size="32"/></manifest:encryption-data></manifest:file-entry></manifest:manifest>`
  const z = new JSZip(); z.file('content.xml', enc); z.file('META-INF/manifest.xml', m)
  return z.generateAsync({ type: 'nodebuffer' })
}

const tool = (cmd: string) => { try { execFileSync('which', [cmd], { stdio: 'ignore' }); return true } catch { return false } }

describe('password-protected files', () => {
  it('decrypts an agile Office package, and tells a missing password from a wrong one', async () => {
    const z = new JSZip(); z.file('word/document.xml', '<w:document>hello</w:document>'.repeat(400))
    const pkg = await z.generateAsync({ type: 'nodebuffer' })
    const locked = encryptAgile(pkg, 'sesame')
    assert.equal(await protectionOf(locked, 'a.docx'), 'office')
    assert.ok(decryptOffice(locked, 'sesame').equals(pkg))
    assert.throws(() => decryptOffice(locked, undefined), (e) => e instanceof PasswordError && !e.incorrect)
    assert.throws(() => decryptOffice(locked, 'nope'), (e) => e instanceof PasswordError && e.incorrect)
  })
  it('reads an encrypted OpenDocument text only with the right password', async () => {
    const b = await encryptOdf('Dear owner', 'pw')
    assert.equal(await protectionOf(b, 'a.odt'), 'odf')
    assert.equal(await unlockOdf(b, 'pw'), 'Dear owner')
    await assert.rejects(unlockOdf(b, undefined), (e) => e instanceof PasswordError && !e.incorrect)
    await assert.rejects(unlockOdf(b, 'x'), (e) => e instanceof PasswordError && e.incorrect)
  })
  it('lists and opens a ZipCrypto zip only with the password', { skip: !tool('zip') }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p113-')), out = path.join(dir, 'a.zip')
    fs.writeFileSync(path.join(dir, 'note.txt'), 'secret text')
    execFileSync('zip', ['-q', '-P', 'pw1', out, 'note.txt'], { cwd: dir })
    const b = fs.readFileSync(out)
    assert.equal(await protectionOf(b, 'a.zip'), 'zip')
    await assert.rejects(listArchive(b, 'a.zip'), (e) => e instanceof PasswordError && !e.incorrect)
    await assert.rejects(listArchive(b, 'a.zip', 'bad'), (e) => e instanceof PasswordError && e.incorrect)
    assert.equal((await listArchive(b, 'a.zip', 'pw1')).entries[0]!.name, 'note.txt')
    assert.deepEqual(await readEntry(b, 'a.zip', 'note.txt', 'pw1'), { kind: 'text', text: 'secret text' })
  })
})

describe('disk images', () => {
  it('lists an HFS+ image and opens a file inside it', { skip: process.platform !== 'darwin' || !tool('hdiutil') }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p113-')), src = path.join(dir, 'src'), out = path.join(dir, 't.dmg')
    fs.mkdirSync(path.join(src, 'sub'), { recursive: true }); fs.writeFileSync(path.join(src, 'sub', 'a.txt'), 'inside')
    try { execFileSync('hdiutil', ['create', '-quiet', '-fs', 'HFS+', '-format', 'UDZO', '-volname', 'T', '-srcfolder', src, out], { stdio: 'ignore' }) } catch { return }
    const l = listDiskImage(fileSource(out))
    assert.ok(l.entries.some((e) => e.name === 'sub/a.txt' && e.size === 6))
    assert.equal(l.read('sub/a.txt', 1024).toString(), 'inside')
  })
})
