import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { prepareOutDir } from '../../sandbox/sandbox.js'
import { targetOf } from '../../toolpipeline.js'
import type { ToolCtx } from '../../tools/types.js'
import { attachments } from '../files/attach.js'
import { diskFiles } from '../files/disk.js'
import { stageInputs } from './tools.js'

// What a script is handed, without running one (python.test.ts does that where Python can make its environment).
test('inputs are copies of the files as they were checked, and land in the job folder', async (t) => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  t.after(cleanup)
  const a = ctx.agents.ensureMain(), c = { ctx, t: targetOf(ctx, { agentId: a.id, sessionId: a.currentSessionId }), signal: new AbortController().signal, turn: { tainted: false, sources: new Set() } } as unknown as ToolCtx
  const { files, outDir } = prepareOutDir(ctx.cfg.dataRoot, a.id, 'runs', 'j')
  fs.mkdirSync(path.join(files, 'docs')); fs.writeFileSync(path.join(files, 'docs/note.txt'), 'from files')
  attachments(ctx).put({ id: 'att1', agentId: a.id, name: 'note.txt', kind: 'text', size: 5, mediaType: 'text/plain', text: 'hello', createdAt: Date.now() } as never)
  const r = await stageInputs(c, files, outDir, ['att1', 'docs/note.txt'], 1000)
  assert.deepEqual(r, { lines: ['.in/note.txt (from attachment att1)', '.in/note (2).txt (from docs/note.txt)'], bytes: 15 })
  const got = (n: string) => fs.readFileSync(path.join(outDir, '.in', n), 'utf8')
  assert.deepEqual([got('note.txt'), got('note (2).txt')], ['hello', 'from files'])
  await assert.rejects(stageInputs(c, files, outDir, ['att1', 'docs/note.txt'], 14), /docs\/note.txt is too large to pass in: inputs take at most 14 B together/); fs.rmSync(path.join(outDir, '.in/note (3).txt'))
  fs.writeFileSync(path.join(outDir, '.in/note (2).txt'), 'changed')
  assert.equal(fs.readFileSync(path.join(files, 'docs/note.txt'), 'utf8'), 'from files')

  // The folder is replaced right after the check (here: while the store is asked for the file's source).
  const other = path.join(root, 'elsewhere'), store = diskFiles(ctx), byPath = store.byPath.bind(store)
  fs.mkdirSync(other); fs.writeFileSync(path.join(other, 'note.txt'), 'made-up-note-4417')
  store.byPath = (ref, rel) => { fs.renameSync(path.join(files, 'docs'), path.join(files, 'before')); fs.symlinkSync(other, path.join(files, 'docs')); return byPath(ref, rel) }
  await assert.rejects(stageInputs(c, files, outDir, ['docs/note.txt'], 1000), /changed while it was read/)
  assert.deepEqual(fs.readdirSync(path.join(outDir, '.in')).sort(), ['note (2).txt', 'note.txt'])
})
