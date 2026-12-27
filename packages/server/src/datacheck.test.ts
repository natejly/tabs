import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { ClaudeClient } from './claude.js'
import { loadConfig } from './config.js'
import { createCtx, type Ctx } from './ctx.js'
import { checkData, type DataCheck } from './datacheck.js'
import { boot, folder, serverDir } from './datalock.helper.js'
import { lockDataRoot } from './datalock.js'
import { Coll, kvSet, openDb } from './db.js'
import { BUILTIN } from './plugins/builtin.js'
import { seal } from './secrets.js'
import { FakeClaude } from './testutil.js'

/** A folder as a server leaves it, with whatever `fill` puts in. */
function site(fill: (ctx: Ctx) => void = () => {}): string {
  const root = folder()
  const ctx = createCtx({ claude: new FakeClaude([]) as ClaudeClient, cfg: loadConfig({}, root), slotDefaults: { retrieval: 'keyword' } as never })
  ctx.agents.ensureMain()
  fill(ctx)
  ctx.tasks.stop(); void ctx.plugins.stop(); ctx.scheduler.stop(); ctx.db.close()
  return root
}
/** The command itself. */
async function command(...args: string[]): Promise<{ code: number | null; out: DataCheck; lines: number }> {
  const child = spawn('node', ['--import', 'tsx', 'src/check.ts', ...args], { cwd: serverDir, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, HOME: folder() } })
  let out = ''
  child.stdout.on('data', (b: Buffer) => { out += b })
  const code = await new Promise<number | null>((r) => child.once('exit', r))
  return { code, out: JSON.parse(out) as DataCheck, lines: out.trim().split('\n').length }
}

test('the command: a good folder is up to date after it, and it says so in one line of JSON; the wrong use ends with 1', { timeout: 120_000 }, async () => {
  const root = site((ctx) => {
    const main = ctx.agents.ensureMain().id
    ctx.agents.create({ name: 'Second' })
    ctx.store('source_tokens').put({ id: 'gh', kind: 'github', sealed: seal(ctx.cfg.dataRoot, 'token-1') } as never)
    kvSet(ctx.db, 'nested', JSON.stringify({ inner: JSON.stringify({ key: seal(ctx.cfg.dataRoot, 'token-2') }) }))
    ctx.tx.add(main, 's', { kind: 'user_message', text: `v1:${'A'.repeat(60)}`, initiator: 'user' } as never) // words in a chat are not a stored sign-in
    // Work that a start would pick up, and must not here.
    kvSet(ctx.db, `queue:${main}`, JSON.stringify([{ messageId: 'q1', text: 'waits', initiator: 'user', at: 1 }]))
    const id = ctx.scheduler.create(main, { name: 'Nightly', prompt: 'do nightly', cron: '0 3 * * *' }).id
    new Coll<never>(ctx.db, 'routines').put({ ...ctx.scheduler.get(id), nextRunAt: 1 } as never)
  })
  const first = await command(root)
  assert.equal(first.code, 0, JSON.stringify(first.out.problems))
  assert.equal(first.lines, 1)
  const { out } = first
  assert.deepEqual([out.ok, out.problems, out.integrity, out.failedMigrations], [true, [], 'ok', []])
  assert.deepEqual(out.secrets, { found: 2, opened: 2, keychain: 0, failed: [] })
  assert.deepEqual(out.rows.agents, { before: 2, after: 2 })
  assert.equal(out.rows.entries!.before! <= out.rows.entries!.after, true)
  assert.equal(out.schema.from, out.schema.to)
  const db = openDb(root)
  assert.equal(new Coll<{ id: string; lastRunAt: number | null }>(db, 'routines').list().find((r) => (r as { name?: string }).name === 'Nightly')!.lastRunAt, null, 'the routine did not run')
  assert.match((db.prepare("SELECT value FROM settings WHERE key LIKE 'queue:%'").get() as { value: string }).value, /waits/)
  db.close()
  for (const f of ['server.json', 'server.lock.json']) assert.equal(fs.existsSync(path.join(root, f)), false, `${f}: nothing listened`)

  const again = await command(root)
  assert.deepEqual([again.code, again.out.changedFiles, again.out.needsFullCopy], [0, { count: 0, files: [] }, false], 'a second run finds nothing to do')
  for (const args of [[], [path.join(root, 'nope')], [folder()]]) {
    const r = await command(...args)
    assert.deepEqual([r.code, r.out.ok, r.out.problems.length], [1, false, 1], String(args))
  }
})

test('an older database is brought up to date, and the versions tell', async () => {
  const root = site()
  const db = openDb(root)
  db.exec("UPDATE agents SET data = json_set(data, '$.name', 'Boathouse')") // the main Bot's name before version 4
  db.pragma('user_version = 3')
  db.close()
  const r = await checkData(root)
  assert.deepEqual([r.ok, r.schema], [true, { from: 3, to: 4 }])
  const after = openDb(root)
  assert.equal(new Coll<{ id: string; name: string }>(after, 'agents').list()[0]!.name, 'Tabby')
  after.close()
})

test('keys that do not fit: the wrong secrets.key and a missing one fail the check; one stale value among good ones is only named', async () => {
  const fill = (n: number) => (ctx: Ctx) => { for (let i = 0; i < n; i++) ctx.store('source_tokens').put({ id: `t${i}`, kind: 'github', sealed: seal(ctx.cfg.dataRoot, `token-${i}`) } as never) }
  const wrong = site(fill(2))
  fs.writeFileSync(path.join(wrong, 'secrets.key'), crypto.randomBytes(32))
  const a = await checkData(wrong)
  assert.deepEqual([a.ok, a.secrets], [false, { found: 2, opened: 0, keychain: 0, failed: [{ table: 'source_tokens', id: 't0' }, { table: 'source_tokens', id: 't1' }] }])
  assert.match(a.problems.join(), /None of the 2 stored sign-ins and keys can be opened: secrets\.key is not the one/)

  const missing = site(fill(1))
  fs.rmSync(path.join(missing, 'secrets.key'))
  assert.match((await checkData(missing)).problems.join(), /secrets\.key is missing/)
  assert.equal(fs.existsSync(path.join(missing, 'secrets.key')), false, 'no new key takes its place')

  const other = folder()
  const stale = site((ctx) => { fill(1)(ctx); ctx.store('source_tokens').put({ id: 'old', kind: 'github', sealed: seal(other, 'x') } as never); ctx.store('vault_secrets').put({ id: 'k', enc: `k1:${'A'.repeat(60)}` } as never) })
  const c = await checkData(stale)
  assert.deepEqual([c.ok, c.secrets], [true, { found: 2, opened: 1, keychain: 1, failed: [{ table: 'source_tokens', id: 'old' }] }])
})

test('a migration that fails, changes files, or may not: each is told apart', async () => {
  const plugin = BUILTIN.find((m) => m.id === 'insight')!, was = plugin.migrate
  const root = site((ctx) => fs.writeFileSync(path.join(ctx.cfg.dataRoot, 'notes.md'), 'old'))
  assert.equal((await checkData(root)).needsFullCopy, true, 'a new folder gets its skill files')
  const run = async (migrate: NonNullable<typeof was>) => { plugin.migrate = migrate; try { return await checkData(root) } finally { plugin.migrate = was } }
  const failed = await run(() => { throw new Error('no such column: x') })
  assert.deepEqual([failed.ok, failed.failedMigrations, failed.needsFullCopy], [false, [{ plugin: 'insight', error: 'no such column: x' }], false])
  assert.match(failed.problems.join(), /The "insight" data could not be brought up to date: no such column: x/)
  const files = await run((ctx) => { fs.writeFileSync(path.join(ctx.cfg.dataRoot, 'notes.md'), 'new shape'); fs.mkdirSync(path.join(ctx.cfg.dataRoot, 'sub')); fs.writeFileSync(path.join(ctx.cfg.dataRoot, 'sub', 'made.md'), '') })
  assert.deepEqual([files.ok, files.changedFiles, files.needsFullCopy], [true, { count: 2, files: ['notes.md', 'sub/made.md'] }, true])
  const denied = await run(() => { throw Object.assign(new Error("EROFS: read-only file system, open 'x'"), { code: 'EROFS' }) })
  assert.deepEqual([denied.ok, denied.needsFullCopy], [false, true])
})

test('it calls no model and starts nothing a migration asks for', async () => {
  const plugin = BUILTIN.find((m) => m.id === 'insight')!, was = plugin.migrate
  const seen: string[] = []
  plugin.migrate = async (ctx) => {
    const main = ctx.agents.ensureMain().id
    void ctx.loop.sendPrompt({ agentId: main, messageId: 'x1', text: 'go', initiator: 'task' })
    ctx.boot.afterHold(() => { seen.push('late part') })
    await ctx.claude.review({ model: 'm', system: 's', user: 'u', schema: {}, agentId: main, source: 'probe' }).then(() => seen.push('answered'), () => {})
  }
  try {
    const root = site()
    assert.equal((await checkData(root)).ok, true)
    assert.deepEqual(seen, [])
    const db = openDb(root)
    assert.equal((db.prepare("SELECT count(*) n FROM entries WHERE kind='assistant_text' OR kind='error'").get() as { n: number }).n, 0)
    db.close()
  } finally { plugin.migrate = was }
})

test('a damaged database and a folder a server uses are refused, with nothing changed', { timeout: 60_000 }, async () => {
  const bad = site()
  const file = path.join(bad, 'server.db'), junk = Buffer.alloc(8192, 0xab)
  fs.writeFileSync(file, junk)
  await assert.rejects(checkData(bad), /its database is damaged/)
  assert.deepEqual(fs.readFileSync(file), junk)

  const used = site()
  const code = `import { lockDataRoot } from './src/datalock.ts'; await lockDataRoot(${JSON.stringify(used)}, 4999); console.log('held'); setInterval(() => {}, 1000)`
  const holder = boot(used, 4999, ['--import', 'tsx', '--input-type=module', '-e', code])
  while (!/held/.test(holder.out())) await new Promise((r) => setTimeout(r, 50))
  const was = fs.statSync(path.join(used, 'server.db')).mtimeMs
  await assert.rejects(checkData(used), /Another Tabs server \(process \d+, port 4999\) is already using/)
  assert.equal(fs.statSync(path.join(used, 'server.db')).mtimeMs, was)
  holder.child.kill('SIGKILL')
  await holder.exit
  const free = await lockDataRoot(used, 1, 2000)
  assert.equal(free.inUse, undefined)
  free.release()
})
