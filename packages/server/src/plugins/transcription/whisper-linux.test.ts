import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { engineDir, installEngine, linuxBuild } from './whisper-linux.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whisper-linux-'))
test.after(() => fs.rmSync(root, { recursive: true, force: true }))

/** A made-up archive laid out like the release's: one folder holding the programs. */
const src = path.join(root, 'src', 'whisper-bin-ubuntu-x64')
fs.mkdirSync(src, { recursive: true })
for (const n of ['whisper-cli', 'whisper-server']) fs.writeFileSync(path.join(src, n), '#!/bin/sh\necho made-up\n', { mode: 0o755 })
execFileSync('tar', ['-czf', path.join(root, 'a.tar.gz'), '-C', path.join(root, 'src'), 'whisper-bin-ubuntu-x64'])
const bytes = fs.readFileSync(path.join(root, 'a.tar.gz'))
const serve = (async () => new Response(bytes)) as unknown as typeof fetch
const sha256 = createHash('sha256').update(bytes).digest('hex')

test('only Linux on x64 and arm64 has a build, pinned by hash', () => {
  assert.match(linuxBuild('linux', 'x64')!.url, /^https:\/\/github\.com\/ggml-org\/whisper\.cpp\/releases\/download\/b5454\/whisper-bin-ubuntu-x64\.tar\.gz$/)
  assert.match(linuxBuild('linux', 'arm64')!.sha256, /^[0-9a-f]{64}$/)
  assert.equal(linuxBuild('darwin', 'x64'), undefined)
  assert.equal(linuxBuild('linux', 'ia32'), undefined)
})

test('install unpacks a matching archive and keeps nothing from a wrong one', async () => {
  const dir = path.join(root, 'data')
  await assert.rejects(installEngine(dir, { url: 'x', sha256: '0'.repeat(64) }, { fetch: serve }), /checksum/)
  assert.deepEqual(fs.readdirSync(dir), [])
  await installEngine(dir, { url: 'x', sha256 }, { fetch: serve })
  assert.deepEqual(fs.readdirSync(dir), [path.basename(engineDir(dir))])
  assert.equal(execFileSync(path.join(engineDir(dir), 'whisper-cli'), { encoding: 'utf8' }), 'made-up\n')
})

test('Install fetches the engine, then the chosen model, and the engine is found in the data folder', async () => {
  const { makeCtx, FakeClaude } = await import('../../testutil.js')
  const { installWhisper, localStatus, setTools } = await import('./whisper.js')
  const { ctx, root: data, cleanup } = makeCtx(new FakeClaude([]))
  const was = process.env.PATH, asked: string[] = []
  process.env.PATH = '/usr/bin:/bin' // tar, and no whisper-cli of the machine's own
  setTools({ brew: null })
  try {
    assert.equal(localStatus(ctx).binary, null)
    await installWhisper({ build: { url: 'engine', sha256 }, fetch: (async (u: string) => (asked.push(u), new Response(u === 'engine' ? bytes : 'not the model'))) as unknown as typeof fetch }, ctx)
    const s = localStatus(ctx)
    assert.equal(s.binary, path.join(engineDir(path.join(data, 'whisper')), 'whisper-cli'))
    assert.match(asked[1]!, /ggml-base\.en\.bin$/)
    assert.match(s.error!, /model failed/) // the stand-in model does not match its pinned hash
    assert.equal(s.ready, false)
  } finally { process.env.PATH = was; setTools(undefined); cleanup() }
})
