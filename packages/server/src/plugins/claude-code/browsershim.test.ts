import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { shimEnv } from './browsershim.js'

const ctx = (v: string | undefined, dataRoot: string) => ({ cfg: { dataRoot }, settings: { pluginSetting: () => v } }) as unknown as Ctx

test('the BROWSER shim is on by default: a marker for a paired computer, a file on a Linux server, nothing on macOS or when turned off', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shim-'))
  assert.deepEqual(shimEnv(ctx('off', root), false, 'linux', {}), {})
  assert.deepEqual(shimEnv(ctx(undefined, root), true), { TABS_BROWSER_SHIM: '1' })
  assert.deepEqual(shimEnv(ctx('on', root), false, 'darwin', {}), {})
  const e = shimEnv(ctx(undefined, root), false, 'linux', {})
  assert.equal(e.BROWSER, path.join(root, 'bin', 'tabs-open'))
  assert.ok(fs.statSync(e.BROWSER!).mode & 0o100)
  for (const BROWSER of ['firefox', '']) assert.deepEqual(shimEnv(ctx(undefined, root), false, 'linux', { BROWSER }), {}, 'an owner BROWSER is kept')
})

test('the shim prints a web address after the sequence and hands anything else to xdg-open, without BROWSER', { skip: process.platform !== 'linux' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shim-'))
  const file = shimEnv(ctx(undefined, root), false, 'linux', {}).BROWSER!
  fs.writeFileSync(path.join(root, 'xdg-open'), '#!/bin/sh\necho "xdg:$1:${BROWSER-unset}"\n', { mode: 0o755 })
  const run = (arg: string) => execFileSync('setsid', ['-w', file, arg], { env: { PATH: `${root}:/usr/bin:/bin`, BROWSER: file }, encoding: 'utf8' }) // setsid: no /dev/tty, so the output is readable
  assert.equal(run('mailto:a@example.com'), 'xdg:mailto:a@example.com:unset\n')
  assert.equal(run('https://example.com/x'), '\x1b]7777;open;https://example.com/x\x07https://example.com/x\n')
})
