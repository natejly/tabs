import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, realpathSync, symlinkSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { copyToDownloads, readTextFileCapped } from './fileOps'

const realOf = (f: string): string | undefined => { try { return realpathSync.native(f) } catch { return undefined } }

test('download and read-text judge the real path: a link inside a root cannot reach a file outside it', () => {
  const base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'fileops-')))
  const root = path.join(base, 'root'), out = path.join(base, 'outside'), dl = path.join(base, 'dl')
  mkdirSync(root); mkdirSync(out); mkdirSync(dl)
  writeFileSync(path.join(out, 'secret.txt'), 'outside')
  writeFileSync(path.join(root, 'ok.txt'), 'inside')
  symlinkSync(path.join(out, 'secret.txt'), path.join(root, 'link.txt'))
  const o = { roots: [root], real: realOf }
  assert.deepEqual(readTextFileCapped(path.join(root, 'ok.txt'), o), { text: 'inside', truncated: false })
  assert.equal(readTextFileCapped(path.join(root, 'link.txt'), o), false)
  assert.equal(copyToDownloads(path.join(root, 'link.txt'), { ...o, downloads: dl }), false)
  assert.equal(existsSync(path.join(dl, 'link.txt')), false)
})
