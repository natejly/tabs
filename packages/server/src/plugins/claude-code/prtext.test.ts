import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { prTemplate, styleLine } from './prtext.js'

test('reads the PR template and ignores a symlinked one', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'prt-'))
  assert.equal(prTemplate(d), '')
  fs.mkdirSync(path.join(d, '.github'))
  fs.writeFileSync(path.join(d, '.github', 'pull_request_template.md'), '## Summary\n')
  assert.equal(prTemplate(d), '## Summary')
  const e = fs.mkdtempSync(path.join(os.tmpdir(), 'prt-'))
  fs.mkdirSync(path.join(e, '.github'))
  fs.symlinkSync(path.join(d, '.github', 'pull_request_template.md'), path.join(e, '.github', 'pull_request_template.md'))
  assert.equal(prTemplate(e), '')
})
test('words the style', () => {
  assert.equal(styleLine({}), '')
  assert.match(styleLine({ commitStyle: 'conventional', commitNotes: 'No emoji' }), /Conventional.*No emoji/)
})
