import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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
  // the folder a link, or a pipe at the name: no template, and no waiting
  const f = fs.mkdtempSync(path.join(os.tmpdir(), 'prt-'))
  fs.symlinkSync(path.join(d, '.github'), path.join(f, '.github'))
  execFileSync('mkfifo', [path.join(f, 'pull_request_template.md')])
  assert.equal(prTemplate(f), '')
  // a checkout reached by another name still has its own
  fs.symlinkSync(d, `${f}/again`)
  assert.equal(prTemplate(`${f}/again`), '## Summary')
})
test('words the style', () => {
  assert.equal(styleLine({}), '')
  assert.match(styleLine({ commitStyle: 'conventional', commitNotes: 'No emoji' }), /Conventional.*No emoji/)
})
