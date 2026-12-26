import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Loader } from './loader.js'

test('the Definitions editor: a file that does not load is refused with its line, a good one is written and listed, delete removes it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-files-'))
  const l = new Loader(dir)
  try {
    const bad = await l.save('a.ts', `export default {\n  name: 'a',\n  run(w: any) { return 1 +  },\n}\n`)
    assert.deepEqual([bad.ok, bad.saved, bad.error?.line], [false, undefined, 3])
    assert.equal(fs.existsSync(path.join(dir, 'a.ts')), false, 'nothing written')
    assert.equal((await l.validate('a.ts', `export default { name: 'a' }`)).ok, false) // no run()
    const line = async (src: string) => { const r = await l.validate('a.ts', src); return r.error && [/daily|boom/.test(r.error.message), r.error.line] }
    assert.deepEqual(await line(`export default { name: 'a', triggers: { daily: '25:99' }, run: () => 1 }`), [true, undefined], 'a line of our own code is not a line of the file')
    assert.deepEqual(await line(`const x = 1\nthrow new Error('boom')\n`), [true, 2])
    const good = await l.save('a.ts', `export default { name: 'a', version: 2, run: () => 1 }\n`)
    assert.deepEqual([good.ok, good.saved, good.name, good.version], [true, true, 'a', '2'])
    assert.deepEqual(l.list().map((f) => [f.file, f.defines]), [['a.ts', [{ name: 'a', version: '2' }]]])
    assert.match(l.read('a.ts'), /version: 2/)
    await assert.rejects(l.save('../x.ts', 'x'), /named with letters/)
    await l.remove('a.ts')
    assert.deepEqual(l.list(), [])
    assert.equal(l.resolve('a')?.version, '2', 'the saved copy still serves a run that needs it')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
