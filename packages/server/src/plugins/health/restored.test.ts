import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { loadConfig } from '../../config.js'
import { createCtx, recover, type Ctx } from '../../ctx.js'
import { backupDb, lastRestore } from '../../db.js'
import { FakeClaude } from '../../testutil.js'
import { publishHealth } from './check.js'

const boot = async (root: string): Promise<Ctx> => { const c = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, root), slotDefaults: { retrieval: 'keyword' } as never }); await recover(c); return c }
const stop = async (c: Ctx) => { c.tasks.stop(); await c.plugins.stop(); c.scheduler.stop(); c.db.close() }
const cards = (c: Ctx) => c.inbox.list().filter((i) => i.id === 'health:restored')

test('a restored copy gives one card with its date, which outlives restarts and clean checks until it is confirmed', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-restored-'))
  try {
    let c = await boot(root)
    c.settings.put({ timezone: 'America/New_York' }, 'owner')
    assert.deepEqual(cards(c), [], 'a clean boot has none')
    const copy = backupDb(c.db, root, 'auto')
    await stop(c)
    fs.renameSync(copy, path.join(path.dirname(copy), 'server-auto-2026-12-03T13-10-00-000Z.db'))
    const file = path.join(root, 'server.db')
    fs.writeFileSync(file, Buffer.alloc(8192, 0xab))
    for (const x of ['-wal', '-shm']) fs.rmSync(file + x, { force: true })

    c = await boot(root)
    const kept = fs.readdirSync(root).find((n) => n.startsWith('server.db.corrupt-'))!
    const [card] = cards(c)
    assert.equal(card!.title, 'Your database was damaged')
    assert.equal(card!.summary, `Tabs restored the copy from Dec 3, 2026, 8:10 AM. Anything after that is missing. The damaged file is kept at ${path.join(root, kept)}.`)
    assert.equal(card!.agentId, c.agents.ensureMain().id)
    publishHealth(c, []) // the daily check found nothing wrong
    assert.equal(cards(c).length, 1)
    await stop(c)

    c = await boot(root)
    assert.deepEqual(cards(c).map((i) => [i.href, i.createdAt]), [[card!.href, card!.createdAt]], 'the same card, not another')
    assert.equal(await c.inbox.act('health:restored', card!.actions![0]!.id), true)
    assert.deepEqual([cards(c), lastRestore(c.db)], [[], undefined])
    await stop(c)

    c = await boot(root)
    assert.deepEqual(cards(c), [], 'gone for good')
    await stop(c)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
