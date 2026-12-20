import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { allFiles } from './attach.js'
import { searchContents } from './filesearch.js'

test('index: .ignore hides tracked and new files, a ! line brings back a .gitignore one, a new file shows up, content search honours it', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'idx-'))
  const w = (f: string, t: string) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), t) }
  try {
    execFileSync('git', ['init', '-q'], { cwd: d })
    w('a.ts', 'needle\n'); w('gen/b.ts', 'needle\n'); w('c.log', 'needle\n'); w('.gitignore', '*.log\n'); w('.ignore', 'gen/\n!c.log\n'); w('.env', 'needle\n')
    execFileSync('git', ['add', 'a.ts', 'gen/b.ts', '.gitignore'], { cwd: d })
    const first = (await allFiles(d, true)).files.sort()
    assert.deepEqual(first, ['.gitignore', '.ignore', 'a.ts', 'c.log'])
    w('d.ts', 'x'); // the watcher, or the five-second window, picks it up; a fresh read always does
    assert.ok((await allFiles(d, true)).set.has('d.ts'))
    const r = await searchContents(d, 'needle', {})
    assert.deepEqual(r.hits.map((h) => h.path).sort(), ['a.ts', 'c.log'])
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
})
