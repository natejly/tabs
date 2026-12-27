import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BotFile } from '@boathouse/protocol'
import { createDockerBox } from './docker.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { targetOf } from '../../toolpipeline.js'
import type { ToolCtx } from '../../tools/types.js'
import { hello, png } from '../../uploads/fixtures/make-fixtures.js'
import { readBlob } from '../../uploads/blobs.js'
import { deliverTool } from './deliver.js'
import { offer, parseScan, scanScript } from './detect.js'
import { diskFiles } from '../files/disk.js'

// Needs a running Docker and the image: BOATHOUSE_DOCKER_TESTS=1 [BOATHOUSE_BOX_IMAGE=node:20-bookworm] pnpm test
test('real Docker box: a PDF and a PNG made in the box are delivered byte for byte; symlinks and outside paths are refused; the scan sees new files', { skip: !process.env.BOATHOUSE_DOCKER_TESTS, timeout: 180_000 }, async () => {
  const box = createDockerBox(process.env.BOATHOUSE_BOX_IMAGE ?? 'node:20-bookworm', { lazyStart: true })
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), box)
  const main = ctx.agents.ensureMain()
  try {
    const t = targetOf(ctx, { agentId: main.id, sessionId: main.currentSessionId })
    const turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
    const run = (input: Record<string, unknown>) =>
      deliverTool.run(input, { ctx, t, turn, authorizedBy: 'standing', signal: new AbortController().signal, toolUseId: 'e', widget: () => '' } as unknown as ToolCtx)
    const started = Date.now()
    const put = (path: string, b: Buffer) => box.exec(main.id, `mkdir -p "$(dirname ${path})" && echo ${b.toString('base64')} | base64 -d > ${path}`)
    assert.equal((await put('/home/box/out/report.pdf', hello())).exitCode, 0)
    assert.equal((await put('/tmp/outputs/chart.png', png())).exitCode, 0)
    await box.exec(main.id, 'echo secret > /home/box/.hidden.pdf; ln -s /etc/hostname /home/box/link.txt; mkdir -p /home/box/real && echo x > /home/box/real/f.txt && ln -s /home/box/real /home/box/dirlink')

    // the end-of-turn scan, on the real find
    const found = parseScan((await box.exec(main.id, scanScript((Date.now() - started) / 1000), { timeoutSec: 30 })).output)
    const names = offer(found, 'Done').map((f) => f.path).sort()
    assert.deepEqual(names, ['/home/box/out/report.pdf', '/tmp/outputs/chart.png'])

    const r = await run({ paths: ['out/report.pdf', '/tmp/outputs/chart.png'] })
    assert.match(r, /Delivered to the owner: report\.pdf.*chart\.png/)
    const rows = Object.fromEntries(diskFiles(ctx).list(main.id).map((f) => [f.name, f]))
    assert.equal(rows['report.pdf']!.kind, 'pdf')
    assert.equal(rows['chart.png']!.kind, 'image')
    assert.deepEqual(readBlob(ctx.cfg.dataRoot, rows['report.pdf']!.blobId!), hello())
    assert.deepEqual(readBlob(ctx.cfg.dataRoot, rows['chart.png']!.blobId!), png())
    assert.equal(ctx.tx.page(main.id, undefined, 50, main.currentSessionId).filter((e) => e.body.kind === 'widget' && e.body.type === 'files.delivered').length, 1)

    await assert.rejects(run({ paths: ['link.txt'] }), /symlink/)
    await assert.rejects(run({ paths: ['dirlink/f.txt'] }), /symlink/)
    await assert.rejects(run({ paths: ['/etc/hostname'] }), /outside the box home/)
    await assert.rejects(run({ paths: ['nope.pdf'] }), /does not exist/)
    await run({ paths: ['real'], zip: true })
    assert.equal(rows['report.pdf']!.id, diskFiles(ctx).list(main.id).find((f) => f.name === 'report.pdf')!.id)
    assert.ok(diskFiles(ctx).list(main.id).some((f) => f.name === 'real.zip' && f.kind === 'other'))
  } finally {
    await box.reset(main.id)
    cleanup()
  }
})
