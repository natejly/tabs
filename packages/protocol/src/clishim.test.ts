import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { addToPath, installShim, shimDir, shimPath, shimScript, shimStatus, uninstallShim } from './clishim.js'

const home = () => mkdtempSync(join(tmpdir(), 'shim-'))

test('install, status, PATH, shadow and uninstall', () => {
  const h = home(), s = shimScript(['/app/Tabs', '/app/cli.mjs'], { ELECTRON_RUN_AS_NODE: '1' })
  assert.match(s, /exec env ELECTRON_RUN_AS_NODE='1' '\/app\/Tabs' '\/app\/cli.mjs' "\$@"/)
  assert.equal(shimStatus(h, s, '').installed, false)
  assert.equal(installShim(h, s).ok, true)
  const st = shimStatus(h, s, `/nonexistent:${shimDir(h)}`)
  assert.deepEqual([st.installed, st.current, st.onPath, st.shadowedBy], [true, true, true, undefined])
  assert.equal(shimStatus(h, 'other', '').current, false)
  const other = join(h, 'x'); mkdirSync(other); writeFileSync(join(other, 'tabs'), '#!/bin/sh\n')
  assert.equal(shimStatus(h, s, `${other}:${shimDir(h)}`).shadowedBy, join(other, 'tabs'))
  assert.equal(uninstallShim(h).ok, true)
  assert.equal(uninstallShim(h).ok, false)
})

test('install refuses a foreign file; PATH line is added once', () => {
  const h = home()
  mkdirSync(shimDir(h), { recursive: true }); writeFileSync(shimPath(h), 'mine')
  const r = installShim(h, shimScript(['x']))
  assert.equal(r.ok, false)
  assert.equal(shimStatus(h, '', '').foreign, true)
  const a = addToPath(h, '/bin/zsh', 'darwin'), b = addToPath(h, '/bin/zsh', 'darwin')
  assert.deepEqual([a.ok && a.changed, b.ok && b.changed], [true, false])
  assert.match(readFileSync(join(h, '.zshrc'), 'utf8'), /\.local\/bin:\$PATH/)
  assert.equal(addToPath(h, undefined, 'win32').ok, false)
})
