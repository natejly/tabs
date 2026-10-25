import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { createCtx } from '../../ctx.js'
import { loadConfig } from '../../config.js'
import { FakeClaude } from '../../testutil.js'
import { diskFiles } from './disk.js'
import { filesDir } from './paths.js'
import { files, versions } from './tools.js'

// Needs a running Docker and the image: BOATHOUSE_DOCKER_TESTS=1 [BOATHOUSE_BOX_IMAGE=node:20-bookworm] pnpm test
// The data folder must be somewhere Docker can mount (the home folder is, the system temp folder is not on Colima), so it sits under the cwd.
test('real Docker box: /home/box/files is the Bot\'s folder (read-write both ways), the watcher adopts what the shell writes, and the file tools see it', { skip: !process.env.BOATHOUSE_DOCKER_TESTS, timeout: 240_000 }, async () => {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.tmp-mount-'))
  const ctx = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({ BOATHOUSE_BOX_IMAGE: process.env.BOATHOUSE_BOX_IMAGE ?? 'node:20-bookworm' }, root) })
  const a = ctx.agents.ensureMain().id
  const box = ctx.slots.get('sandbox', { agent: ctx.agents.get(a)! })
  const dir = filesDir(root, { id: a, shared: false })
  try {
    // host -> box
    diskFiles(ctx).ensure({ id: a, shared: false })
    fs.writeFileSync(path.join(dir, 'from-host.md'), 'hello from the host\n')
    const r = await box.exec(a, 'cat /home/box/files/from-host.md && echo "line from the box" >> /home/box/files/from-host.md && mkdir -p /home/box/files/out && echo "made in the shell" > /home/box/files/out/shell.txt && ls -la /home/box/files | head -5')
    assert.equal(r.exitCode, 0, r.output)
    assert.match(r.output, /hello from the host/)
    // box -> host, byte for byte
    assert.equal(fs.readFileSync(path.join(dir, 'from-host.md'), 'utf8'), 'hello from the host\nline from the box\n')
    assert.equal(fs.readFileSync(path.join(dir, 'out', 'shell.txt'), 'utf8'), 'made in the shell\n')
    // the watcher side: what the shell made becomes files with ids, authored as an owner edit (no turn attributes it)
    const ch = diskFiles(ctx).reconcile({ id: a, shared: false })
    assert.deepEqual(ch.map((c) => c.path).sort(), ['from-host.md', 'out/shell.txt'])
    assert.equal(files(ctx).byPath({ id: a, shared: false }, 'out/shell.txt')!.text, 'made in the shell\n')
    // an owner edit on the host shows up in the box right away
    fs.writeFileSync(path.join(dir, 'from-host.md'), 'edited on the host')
    assert.equal((await box.exec(a, 'cat /home/box/files/from-host.md')).output.trim(), 'edited on the host')
    diskFiles(ctx).reconcile({ id: a, shared: false })
    const f = files(ctx).byPath({ id: a, shared: false }, 'from-host.md')!
    assert.equal(f.version, 2)
    assert.equal(versions(ctx).get(`${f.id}:2`)!.author, 'owner')
    // a symlink made in the box that points out of the folder is never followed by us
    await box.exec(a, 'ln -s /etc/hostname /home/box/files/trap.md')
    assert.deepEqual(diskFiles(ctx).reconcile({ id: a, shared: false }), [])
    assert.equal(files(ctx).byPath({ id: a, shared: false }, 'trap.md'), undefined)
    // the box points .history and a folder at a host folder (a link is only a name: the host would follow it), plants a fifo, and tries a hard link to a host path
    const hostDir = fs.mkdtempSync(path.join(root, 'host-'))
    fs.writeFileSync(path.join(hostDir, 'precious.txt'), 'keep')
    const r2 = await box.exec(a, `cd /home/box/files && rm -rf .history && ln -s ${hostDir} .history && ln -s ${hostDir} escape && mkfifo pipe.md; ln ${hostDir}/precious.txt hard.txt 2>&1; echo done`)
    assert.match(r2.output, /done/)
    assert.equal(fs.existsSync(path.join(dir, 'hard.txt')), false, 'a box cannot hard-link a host file: the host path is not in the box')
    const g = files(ctx).byPath({ id: a, shared: false }, 'from-host.md')!
    files(ctx).put({ ...files(ctx).get(g.id)!, text: 'written by the host after the plant' })
    const { writeFile } = await import('./tools.js')
    writeFile(ctx, { ...files(ctx).get(g.id)!, text: 'second' }, 'owner')
    files(ctx).del(g.id)
    diskFiles(ctx).reconcile({ id: a, shared: false })
    assert.deepEqual(fs.readdirSync(hostDir), ['precious.txt'], 'nothing was written through the planted links')
    assert.equal(fs.readFileSync(path.join(hostDir, 'precious.txt'), 'utf8'), 'keep')
  } finally {
    await box.reset(a).catch(() => {})
    ctx.scheduler.stop(); ctx.db.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
