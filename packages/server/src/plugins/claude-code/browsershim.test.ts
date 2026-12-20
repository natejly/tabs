import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { shimEnv } from './browsershim.js'

const ctx = (v: string, dataRoot: string) => ({ cfg: { dataRoot }, settings: { pluginSetting: () => v } }) as unknown as Ctx

test('the BROWSER shim is off by default, a marker for a paired computer, a file on a Linux server, nothing on macOS', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shim-'))
  assert.deepEqual(shimEnv(ctx('off', root), false, 'linux'), {})
  assert.deepEqual(shimEnv(ctx('on', root), true), { TABS_BROWSER_SHIM: '1' })
  assert.deepEqual(shimEnv(ctx('on', root), false, 'darwin'), {})
  const e = shimEnv(ctx('on', root), false, 'linux')
  assert.equal(e.BROWSER, path.join(root, 'bin', 'tabs-open'))
  assert.ok(fs.statSync(e.BROWSER!).mode & 0o100)
})
