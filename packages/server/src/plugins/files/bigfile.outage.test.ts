import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { putBlob, readBlob } from '../../uploads/blobs.js'
import { docx, hello } from '../../uploads/fixtures/make-fixtures.js'
import { expire, sweep } from './attach.js'
import { bytesAt, forget, post, savedTwice, upload, withCtx } from './bigfile.testutil.js'
import { filesDir } from './paths.js'
import { createFile, files, versions } from './tools.js'

// A folder of one Bot that cannot be read holds up nobody else, and costs no stored original.

const asRoot = process.getuid?.() === 0 // no folder is closed to root
for (const [what, block, known, rounds = [true, false]] of [
  ['its history cannot be opened', (dir) => { fs.chmodSync(path.join(dir, '.history'), 0); return () => fs.chmodSync(path.join(dir, '.history'), 0o755) }],
  ['its folder cannot be entered', (dir) => { fs.chmodSync(dir, 0o644); return () => fs.chmodSync(dir, 0o755) }],
  ['the list of its versions cannot be read', (dir) => { const f = path.join(dir, '.history', 'memo.docx', 'meta.json'); fs.chmodSync(f, 0); return () => fs.chmodSync(f, 0o644) }],
  ['the list of its versions is cut short', (dir) => { const f = path.join(dir, '.history', 'memo.docx', 'meta.json'), b = fs.readFileSync(f); fs.writeFileSync(f, b.subarray(0, 20)); return () => fs.writeFileSync(f, b) }, true, [true]], // (one nobody read before it was damaged: see the test below)
  ['its folder is away', (dir) => { fs.renameSync(dir, `${dir}-away`); return () => { fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(`${dir}-away`, dir) } }],
  ['a file sits where a history folder belongs', (dir) => { fs.rmSync(path.join(dir, '.history', 'sub'), { recursive: true, force: true }); fs.writeFileSync(path.join(dir, '.history', 'sub'), 'x'); return () => fs.rmSync(path.join(dir, '.history', 'sub')) }, true],
] as [string, (dir: string) => () => void, boolean?, boolean[]?][]) {
  test(`one Bot's folder never stops the rest of the server, and no original is lost over it: ${what}`, { skip: asRoot && /cannot be/.test(what), timeout: 60_000 }, () => withCtx(async ({ ctx, a, app }) => {
    const b = ctx.agents.create({ name: 'Second' }).id, dir = filesDir(ctx.cfg.dataRoot, { id: b, shared: false }), root = ctx.cfg.dataRoot
    createFile(ctx, b, 'sub/x.md', 'x', 'agent')
    const memo = await savedTwice(ctx, app, b), gone: string[] = []
    ctx.hub.subscribe((ch, p) => { if (ch === 'canvas' && (p as { type: string }).type === 'deleted') gone.push((p as { id: string }).id) })
    for (const learned of rounds) {
      const note = createFile(ctx, a, `note ${learned}.md`, 'x', 'owner')
      await upload(app, a, 'report.pdf', hello())
      const junk = putBlob(root, Buffer.from(`nobody has this ${learned}`))
      if (!learned) forget(ctx)
      const undo = block(dir)
      try {
        const r = await post(app, `/api/files/${note.id}`, undefined, 'DELETE')
        assert.equal(r.status, 200, await r.clone().text())
        assert.ok(gone.includes(note.id), 'the app hears that it is gone')
        await upload(app, a, 'report.pdf', Buffer.concat([hello(), Buffer.from(`% again ${learned}`)]))
        expire(ctx)
        assert.ok(readBlob(root, memo.first), 'the first original is still there')
        assert.equal(!readBlob(root, junk), learned || !!known, 'nothing is removed while it cannot be told what is still needed')
      } finally { undo() }
      sweep(ctx)
      assert.deepEqual([!!readBlob(root, junk), !!readBlob(root, memo.first)], [false, true], 'cleaned up once it can be read again')
    }
    const r = await post(app, `/api/files/${memo.id}/restore`, { version: memo.version })
    assert.equal(r.status, 200, await r.clone().text())
    assert.ok((await bytesAt(app, memo.id)).equals(docx()))
  }))
}
