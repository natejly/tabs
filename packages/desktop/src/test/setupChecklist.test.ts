import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SetupBoxStatus } from '@boathouse/protocol'
import { rowDot, runtimeRow } from '../renderer/src/components/setupChecklistLib'

const base = (o: Partial<SetupBoxStatus> = {}): SetupBoxStatus => ({
  runtimes: [{ id: 'docker', label: 'Docker', installed: true, running: false }], chosen: 'docker', starting: false,
  install: { how: 'brew', label: 'Install', state: 'idle' }, image: { state: 'idle', tag: 't', lines: [] }, arch: 'arm64', ...o,
})
const dot = (s: SetupBoxStatus) => rowDot(runtimeRow(s).r)

test('runtime: real faults are bad', () => {
  assert.equal(dot(base({ startError: 'boom' })), 'bad')
  assert.equal(dot(base({ runtimes: [], install: { how: 'brew', label: 'Install', state: 'error', error: 'x' } })), 'bad')
})

test('runtime: not running / never installed / finish install are off, not bad', () => {
  assert.equal(dot(base()), 'idle')
  assert.equal(dot(base({ runtimes: [] })), 'idle')
  assert.equal(dot(base({ runtimes: [], install: { how: 'download', label: 'Install', state: 'done' } })), 'idle')
})

test('runtime: running is ok, starting is working', () => {
  assert.equal(dot(base({ runtimes: [{ id: 'docker', label: 'Docker', installed: true, running: true }] })), 'ok')
  assert.equal(dot(base({ starting: true })), 'working')
})

test('rowDot: ok beats busy beats bad beats idle', () => {
  assert.equal(rowDot({ ok: true, busy: true, bad: true }), 'ok')
  assert.equal(rowDot({ ok: false, busy: true, bad: true }), 'working')
  assert.equal(rowDot({ ok: false, bad: true }), 'bad')
  assert.equal(rowDot({ ok: false }), 'idle')
})
