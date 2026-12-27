import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
// @ts-expect-error plain JavaScript, so it runs before anything is installed
import { buildConfig, parseArgs, steps } from '../setup.mjs'
import { RULES } from './worker.js'

const ARGS = ['--bucket=example-backups', '--expected-gb=25']

test('arguments are checked, so a printed command is safe to paste', () => {
  assert.deepEqual(parseArgs(['--', ...ARGS]), { bucket: 'example-backups', expectedGb: '25', config: false })
  assert.deepEqual(parseArgs([...ARGS, '--config']), { bucket: 'example-backups', expectedGb: '25', config: true })
  assert.deepEqual(parseArgs(['--help']), { help: true })
  for (const bad of [[], [ARGS[0]], [ARGS[1]], ['--bucket=a b', ARGS[1]], ['--bucket=x;reboot', ARGS[1]], ['--bucket=Example', ARGS[1]], ['--bucket=ab', ARGS[1]], [ARGS[0], '--expected-gb=0'], [ARGS[0], '--expected-gb=0.0'], [ARGS[0], '--expected-gb=1e3'], [ARGS[0], '--expected-gb=$(id)'], [...ARGS, '--bukcet=x']]) {
    assert.throws(() => parseArgs(bad), Error, bad.join(' '))
  }
  // A secret given by mistake is not repeated on the screen.
  assert.throws(() => parseArgs([...ARGS, '--ping=https://ping.invalid/secret']), (e: Error) => !e.message.includes('secret'))
})

test('the Worker has a timer, the bucket and no address', () => {
  const c = buildConfig({ bucket: 'example-backups', expectedGb: '25' })
  assert.deepEqual(c.triggers, { crons: ['23 * * * *'] })
  assert.deepEqual(c.r2_buckets, [{ binding: 'BUCKET', bucket_name: 'example-backups' }])
  assert.deepEqual(c.vars, { EXPECTED_GB: '25' })
  assert.equal(c.workers_dev, false)
  assert.equal(c.preview_urls, false)
  for (const k of ['route', 'routes', 'assets', 'account_id']) assert.equal(k in c, false, k)
})

test('the bucket rules it prints are the ones the Worker checks', () => {
  const lines: string[] = steps({ bucket: 'example-backups', expectedGb: '25' }).flatMap(([, c]: [string, string[]]) => c)
  const read = (re: RegExp): Record<string, number> => Object.fromEntries(lines.flatMap((l) => { const m = re.exec(l); return m ? [[m[1]!, Number(m[2])]] : [] }))
  const want = (k: 'lockDays' | 'deleteDays'): Record<string, number> => Object.fromEntries(Object.entries(RULES).flatMap(([p, r]) => (r[k] ? [[p, r[k]]] : [])))
  assert.deepEqual(read(/lock add example-backups \S+ (\S+) --retention-days (\d+)$/), want('lockDays'))
  assert.deepEqual(read(/lifecycle add example-backups \S+ (\S+) --expire-days (\d+)$/), want('deleteDays'))
  // A file must be deletable by the time its rule says so.
  for (const r of Object.values(RULES)) assert.ok((r.lockDays ?? 0) <= (r.deleteDays ?? 0))
  assert.ok(!lines.some((l) => /delete .*--force|bulk|object (put|delete)/.test(l)))
})

test('setup.mjs only prints', () => {
  // Under Node's permission model a write or a child process is an error.
  const run = (...args: string[]) => spawnSync(process.execPath, ['--permission', '--allow-fs-read=*', fileURLToPath(new URL('../setup.mjs', import.meta.url)), ...args], { encoding: 'utf8' })
  const all = run(...ARGS)
  assert.equal(all.status, 0, all.stderr)
  assert.match(all.stdout, /^Nothing has been changed\. Run these yourself/)
  assert.match(all.stdout, /secret put PING_URL/)
  assert.deepEqual(JSON.parse(run(...ARGS, '--config').stdout), buildConfig({ bucket: 'example-backups', expectedGb: '25' }))
  const none = run()
  assert.equal(none.status, 1)
  assert.match(none.stderr, /Usage:/)
})
