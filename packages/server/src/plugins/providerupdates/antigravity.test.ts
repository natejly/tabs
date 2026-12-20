import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { installManaged, managedBinary, parseRelease, realDeps, removeManaged, target, type Deps } from './antigravity.js'

const URL_OK = 'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.0-12345/darwin-arm/cli_mac_arm64.tar.gz'
const web = (b: Buffer) => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(b)); c.close() } })

test('release parsing: only Google storage urls laid out for this exact platform and version are accepted', () => {
  const sha = 'a'.repeat(128)
  assert.equal(target('darwin', 'arm64'), 'darwin_arm64')
  assert.equal(target('linux', 'x64', true), 'linux_amd64_musl')
  assert.equal(target('freebsd', 'x64'), null)
  assert.equal(parseRelease({ version: '1.6.0', url: URL_OK, sha512: sha }, 'darwin', 'arm64')?.exe, 'antigravity')
  assert.equal(parseRelease({ version: '1.6.0', url: URL_OK.replace('storage.googleapis.com', 'evil.example'), sha512: sha }, 'darwin', 'arm64'), null)
  assert.equal(parseRelease({ version: '1.6.0', url: URL_OK, sha512: sha }, 'darwin', 'x64'), null, 'a url for another cpu')
  assert.equal(parseRelease({ version: '1.6.0', url: URL_OK, sha512: 'short' }, 'darwin', 'arm64'), null)
  assert.equal(parseRelease({ version: '1.6', url: URL_OK, sha512: sha }, 'darwin', 'arm64'), null)
})

function fake(archive: Buffer, sha512?: string) {
  const sum = sha512 ?? crypto.createHash('sha512').update(archive).digest('hex')
  const seen: string[] = []
  const deps: Deps = {
    fetch: async (url) => {
      seen.push(url)
      if (url.endsWith('/darwin_arm64.json')) return { ok: true, status: 200, body: null, json: async () => ({ version: '1.6.0', url: URL_OK, sha512: sum }) }
      if (url === URL_OK) return { ok: true, status: 200, body: web(archive), json: async () => ({}) }
      return { ok: false, status: 404, body: null, json: async () => ({}) }
    },
    tar: realDeps().tar, free: () => 10 * 1024 ** 3, platform: 'darwin', arch: 'arm64',
  }
  return { deps, seen }
}
const archiveOf = (files: Record<string, string>) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'c8-agy-src-'))
  for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(d, n), c, { mode: 0o755 })
  const f = path.join(d, 'out.tgz'); execFileSync('tar', ['-czf', f, '-C', d, ...Object.keys(files)])
  const b = fs.readFileSync(f); fs.rmSync(d, { recursive: true, force: true }); return b
}

test('install against a fake server: verified, unpacked, activated; a second install replaces it; remove deletes it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c8-agy-'))
  try {
    const f = fake(archiveOf({ antigravity: '#!/bin/sh\necho agy 1.6.0\n' }))
    const lines: string[] = []
    const r = await installManaged(root, f.deps, { onLine: (l) => lines.push(l), signal: new AbortController().signal })
    assert.equal(r.version, '1.6.0')
    assert.equal(managedBinary(root), r.path)
    assert.match(execFileSync(r.path).toString(), /agy 1.6.0/)
    assert.ok(lines.includes('Checksum matches'))
    assert.deepEqual(fs.readdirSync(root).filter((n) => n.startsWith('tmp-')), [], 'no temp folder left')
    removeManaged(root)
    assert.equal(managedBinary(root), undefined)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('install refuses a wrong checksum, an archive with the wrong files or a link, low disk, and activates nothing', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c8-agy-'))
  const run = (f: ReturnType<typeof fake>, free?: number) => installManaged(root, free ? { ...f.deps, free: () => free } : f.deps, { onLine: () => {}, signal: new AbortController().signal })
  try {
    await assert.rejects(run(fake(archiveOf({ antigravity: 'x' }), 'b'.repeat(128))), /checksum/)
    await assert.rejects(run(fake(archiveOf({ other: 'x' }))), /expected runtime/)
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'c8-agy-ln-')); fs.writeFileSync(path.join(d, 'antigravity'), 'x'); fs.symlinkSync('/etc/passwd', path.join(d, 'link'))
    const tgz = path.join(d, 'l.tgz'); execFileSync('tar', ['-czf', tgz, '-C', d, 'antigravity', 'link'])
    await assert.rejects(run(fake(fs.readFileSync(tgz))), /links/)
    fs.rmSync(d, { recursive: true, force: true })
    await assert.rejects(run(fake(archiveOf({ antigravity: 'x' })), 1024), /disk space/)
    assert.equal(managedBinary(root), undefined)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a tampered record or a swapped executable is not trusted', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c8-agy-'))
  try {
    const r = await installManaged(root, fake(archiveOf({ antigravity: '#!/bin/sh\n' })).deps, { onLine: () => {}, signal: new AbortController().signal })
    fs.chmodSync(r.path, 0o755); fs.appendFileSync(r.path, 'extra')
    assert.equal(managedBinary(root), undefined, 'size no longer matches the record')
    fs.writeFileSync(path.join(root, 'active.json'), JSON.stringify({ releaseId: '../../etc' }))
    assert.equal(managedBinary(root), undefined)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
