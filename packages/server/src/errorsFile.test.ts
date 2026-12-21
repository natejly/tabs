import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { clearErrors, ERRORS_MAX_BYTES, ERRORS_TAIL_BYTES, initErrors, readTail, recentErrors, recordError } from './errors.js'
import { log } from './log.js'

const line = (i: number, pad = 0) => `${JSON.stringify({ ts: new Date(1_700_000_000_000 + i * 1000).toISOString(), source: 'test', scope: 'x', level: 'soft', surface: 'server', msg: `m${i}${'p'.repeat(pad)}` })}\n`
const root = () => fs.mkdtempSync(path.join(os.tmpdir(), 'errfile-'))

test('startup reads only the tail of a huge errors.jsonl', () => {
  const r = root(); clearErrors()
  try {
    fs.mkdirSync(path.join(r, 'logs'))
    const f = path.join(r, 'logs', 'errors.jsonl')
    const fd = fs.openSync(f, 'w')
    for (let i = 0; i < 40_000; i++) fs.writeSync(fd, line(i, 200)) // about 9 MB
    fs.closeSync(fd)
    assert.ok(fs.statSync(f).size > 4 * ERRORS_TAIL_BYTES)
    const t = readTail(f, ERRORS_TAIL_BYTES)
    assert.ok(Buffer.byteLength(t.text) <= ERRORS_TAIL_BYTES)
    assert.ok(t.text.startsWith('{')) // the cut first line is dropped
    initErrors(r)
    assert.equal(recentErrors().length, 100)
    assert.equal(recentErrors()[0]!.msg.startsWith('m39999'), true) // newest first
  } finally { clearErrors(); initErrors(':memory:'); fs.rmSync(r, { recursive: true, force: true }) }
})

test('errors.jsonl rotates to .1 past the size cap, and startup falls back to .1 when the active file is short', () => {
  const r = root(); clearErrors()
  try {
    fs.mkdirSync(path.join(r, 'logs'))
    const f = path.join(r, 'logs', 'errors.jsonl')
    fs.writeFileSync(f, Buffer.alloc(ERRORS_MAX_BYTES + 10, 'a'))
    initErrors(r)
    recordError(new Error('after rotation'), { source: 'test' })
    assert.equal(fs.statSync(`${f}.1`).size, ERRORS_MAX_BYTES + 10)
    assert.ok(fs.statSync(f).size < 4096)
    // an older generation with real records, a short active file
    fs.writeFileSync(`${f}.1`, line(1) + line(2))
    clearErrors(); initErrors(r)
    assert.deepEqual(recentErrors().map((e) => e.msg), ['after rotation', 'm2', 'm1'])
  } finally { clearErrors(); initErrors(':memory:'); fs.rmSync(r, { recursive: true, force: true }) }
})

test('readTail: a missing file is quiet, any other read error is logged', () => {
  const r = root()
  const warns: string[] = []
  const orig = log.warn
  log.warn = (_s: string, m: string) => { warns.push(m) }
  try {
    assert.deepEqual(readTail(path.join(r, 'nope.jsonl'), 100), { text: '', size: 0 })
    assert.equal(warns.length, 0)
    assert.deepEqual(readTail(r, 100).text, '') // a directory: EISDIR
    assert.equal(warns.length, 1)
  } finally { log.warn = orig; fs.rmSync(r, { recursive: true, force: true }) }
})
