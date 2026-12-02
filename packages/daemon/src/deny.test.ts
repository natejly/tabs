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

// ---- the refusal text: the data folder gets an actionable one, everything else keeps the generic text ----
import { createExecutor } from './executor.js'
import { commandDenial, DENIED_COMMAND, DENIED_DATA_ROOT } from './deny.js'
import type { ResponseFrame } from '@boathouse/protocol'

test('a command naming the data folder is refused with the library_export text; other denials keep the generic one', () => {
  const lib = `${data}/library/3f9a8c1e-4b2d-4c7a-9e51-0a1b2c3d4e5c/Econ Memo.docx`
  for (const c of [
    `soffice --headless --convert-to pdf --outdir /tmp/econpdf "${lib}"`, `cat ~/.boathouse/library/x.docx`, `cp $HOME/.boathouse/db.sqlite /tmp`, `cat ${data}/.env`, // an .env under the data folder is a data-folder read first
  ]) assert.equal(commandDenial(c, ctx), DENIED_DATA_ROOT, c)
  assert.match(DENIED_DATA_ROOT, /^Tabs' data folder is off-limits to commands; use library_export to get a copy of a Library file\.$/)
  for (const c of ['sudo ls', 'cat ~/.ssh/id_rsa', 'cat .env', 'rm -rf ~/*']) assert.equal(commandDenial(c, ctx), DENIED_COMMAND, c)
  for (const c of ['ls ~/Documents', 'soffice --convert-to pdf /tmp/x.docx']) assert.equal(commandDenial(c, ctx), undefined, c)
  assert.equal(deniedCommand(`cat ${lib}`, ctx), true, 'still denied: only the words changed')
})

test('executor: an exec naming the data folder is refused with the actionable text and never spawns', async () => {
  const frames: ResponseFrame[] = []
  const ex = createExecutor({ journal: null, getSettings: () => ({ localToolPermission: 'always', localRoot: home }), send: (f) => frames.push(f), deny: ctx })
  await ex.handle({ type: 'exec', requestId: 'd1', kind: 'shell', command: `soffice --headless --convert-to pdf --outdir /tmp/econpdf "${data}/library/ab/Econ Memo.docx"`, timeoutSec: 30, authorizedBy: 'approval' })
  assert.deepEqual(frames.map((f) => f.type), ['refused'])
  assert.equal((frames[0] as { reason: string }).reason, DENIED_DATA_ROOT)
})
