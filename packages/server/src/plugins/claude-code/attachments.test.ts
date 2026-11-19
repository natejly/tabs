import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { MAX_ATTACHMENT_BYTES, sanitizeName, saveAttachment } from './attachments.js'

test('sanitizeName keeps one safe segment and the extension', () => {
  assert.equal(sanitizeName('../../etc/passwd'), 'passwd')
  assert.equal(sanitizeName('C:\\Users\\me\\shot 1.PNG'), 'shot_1.PNG')
  assert.equal(sanitizeName('.hidden'), 'hidden')
  assert.equal(sanitizeName('///'), 'file')
  assert.equal(sanitizeName('a$b;c.png'), 'a_b_c.png')
  const long = sanitizeName(`${'x'.repeat(200)}.png`)
  assert.equal(long.length, 80)
  assert.ok(long.endsWith('.png'))
})

test('saveAttachment writes under the dir and rejects empty or oversized data', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-'))
  try {
    const r = saveAttachment(dir, '../x y.png', Buffer.from('hello').toString('base64'))
    assert.ok(r.path.startsWith(dir + path.sep))
    assert.equal(path.basename(r.path), 'x_y.png')
    assert.equal(fs.readFileSync(r.path, 'utf8'), 'hello')
    assert.throws(() => saveAttachment(dir, 'a.png', '!!!'), /empty/)
    assert.throws(() => saveAttachment(dir, 'a.bin', Buffer.alloc(MAX_ATTACHMENT_BYTES + 1).toString('base64')), /20 MB/)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
