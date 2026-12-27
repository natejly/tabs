import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SANDBOX_FILES, findJunk, keepFile } from './bundle-clean.mjs'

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

test('stage-server.mjs stages every sandbox runtime file and the deck scripts, and each exists in the source tree', () => {
  const src = join(import.meta.dirname, '../packages/server/src')
  for (const f of SANDBOX_FILES) assert.ok(existsSync(join(src, 'sandbox', f)), f)
  assert.ok(['render.py', 'grid.py', 'check.py'].every((f) => existsSync(join(src, 'plugins/genui/deck/py', f))))
  const pkg = readFileSync(join(import.meta.dirname, 'stage-server.mjs'), 'utf8')
  assert.match(pkg, /for \(const f of SANDBOX_FILES\) cpSync\(resolve\(root, 'packages\/server\/src\/sandbox', f\), `\$\{stage\}\/sandbox\/\$\{f\}`/)
  assert.match(pkg, /cpSync\(resolve\(root, 'packages\/server\/src\/plugins\/genui\/deck\/py'\), `\$\{stage\}\/deck\/py`/)
  assert.ok(keepFile('/x/py/render.py'), 'filter keeps the vendored scripts')
})
