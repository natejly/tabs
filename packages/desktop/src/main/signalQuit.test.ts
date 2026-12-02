import assert from 'node:assert/strict'
import { test } from 'node:test'
import { quitOnSignal } from './signalQuit'

test('signal quits, then force-exits with 128+signo if the quit is cancelled', () => {
  const log: string[] = []
  let fire = () => {}
  const on = quitOnSignal({ quit: () => log.push('quit'), exit: (c) => log.push(`exit ${c}`), setTimer: (fn, ms) => { fire = fn; log.push(`timer ${ms}`); return { unref() { log.push('unref') } } } })
  on('SIGTERM')
  assert.deepEqual(log, ['quit', 'timer 5000', 'unref'])
  fire()
  assert.equal(log.at(-1), 'exit 143')
  on('SIGINT'); fire()
  assert.equal(log.at(-1), 'exit 130')
})
