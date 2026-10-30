import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findJunk, keepFile } from './bundle-clean.mjs'

const mk = () => {
  const d = mkdtempSync(join(tmpdir(), 'bc-'))
  mkdirSync(join(d, 'a/__pycache__'), { recursive: true })
  for (const f of ['a/ok.py', 'a/test_x.py', 'a/y.pyc', 'a/.DS_Store', 'a/__pycache__/z.pyc']) writeFileSync(join(d, f), '')
  return d
}

test('keepFile skips junk, keeps real files', () => {
  assert.equal(keepFile('/x/__pycache__'), false)
  assert.equal(keepFile('/x/m.pyc'), false)
  assert.equal(keepFile('/x/test_m.py'), false)
  assert.equal(keepFile('/x/.DS_Store'), false)
  assert.equal(keepFile('/x/main.py'), true)
  assert.equal(keepFile('/x/Dockerfile'), true)
})

test('findJunk finds pycache/pyc; empty after a filtered copy', () => {
  const d = mk(), out = mkdtempSync(join(tmpdir(), 'bc-'))
  try {
    assert.deepEqual(findJunk(d).sort(), ['a/__pycache__', 'a/y.pyc'])
    cpSync(d, out, { recursive: true, filter: keepFile })
    assert.deepEqual(findJunk(out), [])
    assert.ok(existsSync(join(out, 'a/ok.py')))
  } finally { rmSync(d, { recursive: true }); rmSync(out, { recursive: true }) }
})
