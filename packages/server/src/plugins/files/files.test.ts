import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { materialize, type Attachment } from './attach.js'
import { filesDir } from './paths.js'

// S13: the box writes the files folder, so a link it plants must never make the server write elsewhere.
function setup() {
  const m = makeCtx(new FakeClaude([]))
  const host = fs.mkdtempSync(path.join(os.tmpdir(), 'host-victim-'))
  const main = m.ctx.agents.ensureMain()
  const a = { id: 'att1', agentId: main.id, name: 'x.txt', kind: 'text', size: 5, text: 'PAYLOAD-FROM-ATTACHMENT', createdAt: Date.now() } as unknown as Attachment
  const root = filesDir(m.ctx.cfg.dataRoot, { id: main.id, shared: false })
  return { ...m, host, a, root, dir: path.join(root, '.attachments', a.id), done: () => { fs.rmSync(host, { recursive: true, force: true }); m.cleanup() } }
}

test('materialize does not follow a symlink planted at the destination file', () => {
  const s = setup()
  try {
    fs.mkdirSync(s.dir, { recursive: true })
    const target = path.join(s.host, 'evil.plist')
    fs.symlinkSync(target, path.join(s.dir, 'x.txt'))
    materialize(s.ctx, s.a)
    assert.equal(fs.existsSync(target), false)
  } finally { s.done() }
})

test('materialize does not follow a symlink planted for the attachment folder or .attachments', () => {
  for (const plant of ['id', 'top'] as const) {
    const s = setup()
    try {
      fs.mkdirSync(path.join(s.root, '.attachments'), { recursive: true })
      if (plant === 'id') fs.symlinkSync(s.host, s.dir)
      else { fs.rmSync(path.join(s.root, '.attachments'), { recursive: true }); fs.symlinkSync(s.host, path.join(s.root, '.attachments')) }
      materialize(s.ctx, s.a)
      assert.deepEqual(fs.readdirSync(s.host), [], plant)
    } finally { s.done() }
  }
})

test('materialize still writes a normal copy inside the files folder', () => {
  const s = setup()
  try {
    const dst = materialize(s.ctx, s.a)!
    assert.ok(dst.startsWith(fs.realpathSync(s.root)) || dst.startsWith(s.root))
    assert.equal(fs.readFileSync(dst, 'utf8'), 'PAYLOAD-FROM-ATTACHMENT')
  } finally { s.done() }
})
