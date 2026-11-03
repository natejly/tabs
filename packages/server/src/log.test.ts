import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, test } from 'node:test'
import { initLog, log } from './log.js'
import { rememberSecret } from './redact.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boathouse-log-'))
const env = process.env.BOATHOUSE_LOG_LEVEL
after(() => {
  if (env === undefined) delete process.env.BOATHOUSE_LOG_LEVEL
  else process.env.BOATHOUSE_LOG_LEVEL = env
  fs.rmSync(dir, { recursive: true, force: true })
  fs.rmSync(path.resolve(':memory:'), { recursive: true, force: true })
})

const read = () => {
  const f = path.join(dir, 'logs', 'server.log')
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''
}

describe('log', { concurrency: 1 }, () => {
  test('BOATHOUSE_STDERR_LOGFILE=1 skips the file append; unset appends', () => {
    delete process.env.BOATHOUSE_LOG_LEVEL
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'boathouse-log-dup-'))
    const f = path.join(d, 'logs', 'server.log')
    const orig = process.stderr.write
    process.stderr.write = (() => true) as typeof process.stderr.write
    try {
      process.env.BOATHOUSE_STDERR_LOGFILE = '1'
      initLog(d)
      log.info('server', 'redirected')
      assert.equal(fs.existsSync(f), false)
      delete process.env.BOATHOUSE_STDERR_LOGFILE
      initLog(d)
      log.info('server', 'standalone')
      assert.match(fs.readFileSync(f, 'utf8'), /standalone/)
    } finally { process.stderr.write = orig; delete process.env.BOATHOUSE_STDERR_LOGFILE; fs.rmSync(d, { recursive: true, force: true }) }
  })

  test('default level is info: debug is dropped, info is a JSON line on stderr and in the log file', () => {
    delete process.env.BOATHOUSE_LOG_LEVEL
    initLog(dir)
    const got: string[] = []
    const orig = process.stderr.write
    process.stderr.write = ((c: string | Uint8Array) => (got.push(String(c)), true)) as typeof process.stderr.write
    try {
      log.debug('server', 'hidden-debug')
      log.info('server', 'hello', { n: 1 })
    } finally { process.stderr.write = orig }
    assert.equal(fs.existsSync(path.join(dir, 'logs', 'server.log')), true)
    assert.equal(read().includes('hidden-debug'), false)
    const row = JSON.parse(read().trim())
    assert.equal(typeof row.ts, 'string')
    assert.equal(row.level, 'info')
    assert.equal(row.scope, 'server')
    assert.equal(row.msg, 'hello')
    assert.deepEqual(row.fields, { n: 1 })
    assert.ok(got.some((s) => s.includes('"msg":"hello"')))
    assert.equal((fs.statSync(path.join(dir, 'logs', 'server.log')).mode & 0o777), 0o600)
  })

  test('BOATHOUSE_LOG_LEVEL=warn drops info and keeps warn and error', () => {
    process.env.BOATHOUSE_LOG_LEVEL = 'warn'
    initLog(dir)
    log.info('server', 'no-info-line')
    log.warn('box', 'kept-warn')
    log.error('box', 'kept-error')
    const text = read()
    assert.equal(text.includes('no-info-line'), false)
    assert.match(text, /"level":"warn".*"kept-warn"/)
    assert.match(text, /"level":"error".*"kept-error"/)
  })

  test('BOATHOUSE_LOG_LEVEL=debug keeps debug', () => {
    process.env.BOATHOUSE_LOG_LEVEL = 'debug'
    initLog(dir)
    log.debug('server', 'shown-debug')
    assert.match(read(), /shown-debug/)
  })

  test('redacts secrets in the message and in fields', () => {
    delete process.env.BOATHOUSE_LOG_LEVEL
    initLog(dir)
    rememberSecret('fwtest_abcdefghijklmnop')
    log.info('auth', 'token Bearer abcdefghijklmnopqrstuvwxyz and fwtest_abcdefghijklmnop', { note: 'password=hunter2hunter2' })
    const text = read()
    assert.equal(text.includes('abcdefghijklmnopqrstuvwxyz'), false)
    assert.equal(text.includes('fwtest_abcdefghijklmnop'), false)
    assert.equal(text.includes('hunter2hunter2'), false)
    assert.match(text, /\[secret hidden\]/)
  })

  test('rotates server.log at the size cap and keeps three files', () => {
    delete process.env.BOATHOUSE_LOG_LEVEL
    const rot = path.join(dir, 'rot')
    fs.mkdirSync(rot)
    initLog(rot, { maxBytes: 80 })
    for (let i = 0; i < 6; i++) log.info('server', `rotate-line-${i}-xxxxxxxxxxxxxxxxxxxxxxxx`)
    const logs = path.join(rot, 'logs')
    assert.equal(fs.existsSync(path.join(logs, 'server.log.2')), true)
    assert.equal(fs.existsSync(path.join(logs, 'server.log.3')), false)
    assert.match(fs.readFileSync(path.join(logs, 'server.log'), 'utf8'), /rotate-line-5/)
    assert.match(fs.readFileSync(path.join(logs, 'server.log.1'), 'utf8'), /rotate-line-4/)
    assert.match(fs.readFileSync(path.join(logs, 'server.log.2'), 'utf8'), /rotate-line-3/)
  })

  test(':memory: writes stderr only', () => {
    delete process.env.BOATHOUSE_LOG_LEVEL
    initLog(':memory:')
    log.info('server', 'memory-only-line')
    assert.equal(fs.existsSync(path.resolve(':memory:')), false)
  })
})
