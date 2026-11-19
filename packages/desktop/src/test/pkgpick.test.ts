import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { readPackage } from '../main/pkgpick'

test('readPackage: folder text is read, other types are named with empty text, tooling dirs skipped', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pick-'))
  fs.mkdirSync(path.join(d, 'skills/a'), { recursive: true })
  fs.mkdirSync(path.join(d, '.git'))
  fs.writeFileSync(path.join(d, 'boathouse-plugin.json'), '{"format":1}')
  fs.writeFileSync(path.join(d, 'skills/a/SKILL.md'), 'hi')
  fs.writeFileSync(path.join(d, 'evil.py'), 'import os')
  fs.writeFileSync(path.join(d, '.git/config'), 'x')
  const p = readPackage(d)
  assert.equal(p.kind, 'folder')
  if (p.kind === 'folder') assert.deepEqual(p.files, { 'boathouse-plugin.json': '{"format":1}', 'skills/a/SKILL.md': 'hi', 'evil.py': '' })
  fs.rmSync(d, { recursive: true })
})

test('readPackage: a zip is returned as bytes; oversize files are refused', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pick-'))
  fs.writeFileSync(path.join(d, 'a.zip'), Buffer.from([0x50, 0x4b, 3, 4]))
  const z = readPackage(path.join(d, 'a.zip'))
  assert.equal(z.kind, 'zip')
  fs.writeFileSync(path.join(d, 'big.md'), 'x'.repeat(1_000_001))
  fs.mkdirSync(path.join(d, 'f'))
  fs.writeFileSync(path.join(d, 'f/big.md'), 'x'.repeat(1_000_001))
  assert.throws(() => readPackage(path.join(d, 'f')), /larger than 1 MB/)
  fs.rmSync(d, { recursive: true })
})
