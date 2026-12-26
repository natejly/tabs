import assert from 'node:assert/strict'
import { test } from 'node:test'
// @ts-expect-error plain JavaScript, so it runs before anything is installed
import { buildConfig, databaseId, deployedUrl, parseArgs } from '../setup.mjs'

const CLIENT = '1234-abc.apps.googleusercontent.com'

test('arguments are checked', () => {
  assert.deepEqual(parseArgs(['--', '--email=Me@Example.com', `--client=${CLIENT}, 5-d.apps.googleusercontent.com`, '--dry-run']),
    { email: 'me@example.com', client: `${CLIENT},5-d.apps.googleusercontent.com`, dryRun: true })
  assert.deepEqual(parseArgs(['--help']), { help: true })
  for (const bad of [[], ['--email=me@example.com'], [`--client=${CLIENT}`], ['--email=nobody', `--client=${CLIENT}`], ['--email=a@b.co', '--client=abc'],
    ['--email=a@b.co', `--client=${CLIENT}`, '--acount=x'], ['--email=a@b.co', `--client=${CLIENT}`, '--account=zz']]) {
    assert.throws(() => parseArgs(bad), Error, bad.join(' '))
  }
})

test('an update reuses what was saved, and arguments win', () => {
  const saved = buildConfig({ email: 'me@example.com', client: CLIENT, account: 'a'.repeat(32), databaseId: 'id' })
  assert.deepEqual(parseArgs([], saved), { email: 'me@example.com', client: CLIENT, account: 'a'.repeat(32), dryRun: false })
  assert.equal(parseArgs(['--email=new@example.com'], saved).email, 'new@example.com')
})

test('the config binds the database and sweeps daily', () => {
  const c = buildConfig({ email: 'me@example.com', client: CLIENT, databaseId: 'abc' })
  assert.deepEqual(c.d1_databases, [{ binding: 'DB', database_name: 'tabs-cloud', database_id: 'abc' }])
  assert.deepEqual(c.vars, { OWNER_EMAIL: 'me@example.com', GOOGLE_CLIENT_IDS: CLIENT })
  assert.equal(c.triggers.crons.length, 1)
  assert.equal('account_id' in c, false)
})

test('wrangler output is read', () => {
  assert.equal(databaseId('[{"name":"other","uuid":"1"},{"name":"tabs-cloud","uuid":"2"}]'), '2')
  assert.equal(databaseId('[]'), undefined)
  assert.equal(deployedUrl('{"type":"wrangler-session"}\n{"type":"deploy","targets":["https://tabs-cloud.me.workers.dev","schedule: 17 3 * * *"]}\n'), 'https://tabs-cloud.me.workers.dev')
  assert.equal(deployedUrl('{"type":"wrangler-session"}\n'), undefined)
})
