import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deniedCommand, deniedPath } from './deny.js'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'deny-home-')))
const data = join(home, '.boathouse')
mkdirSync(data, { recursive: true })
const ctx = { home, dataRoot: data }

test('linux credential stores are denied', () => {
  for (const rel of [
    '.config/google-chrome', '.config/chromium', '.config/BraveSoftware', '.config/microsoft-edge', '.mozilla', 'snap/chromium', 'snap/firefox',
    '.local/share/keyrings', '.password-store', '.config/Slack', '.config/1Password', '.thunderbird',
  ]) {
    const dir = join(home, rel)
    assert.ok(deniedPath(dir, ctx), `read ${rel}`)
    assert.ok(deniedPath(join(dir, 'Default', 'Login Data'), ctx), `read inside ${rel}`) // read and ls both reach deniedPath
    assert.ok(deniedCommand(`cat ~/${rel}/x`, ctx), `shell ~ ${rel}`)
    assert.ok(deniedCommand(`ls ${dir}`, ctx), `shell abs ${rel}`)
  }
  for (const rel of ['.config/some-other-app', 'snap/other', 'Documents/.mozilla-notes'])
    assert.ok(!deniedPath(join(home, rel, 'x'), ctx), `allowed ${rel}`)
})
