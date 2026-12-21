// LG-RAIL round 6: the Update dialog must not say "up to date" unless the check finished and found nothing.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { DesktopUpdateStatus } from '@boathouse/protocol'
import { nothingToUpdateLine, summarize } from '../renderer/src/lib/updates'

const app = (phase: DesktopUpdateStatus['phase'], o: Partial<DesktopUpdateStatus> = {}): DesktopUpdateStatus => ({ phase, version: '1.0.0', channel: 'stable', ...o })
const UP = 'Everything is up to date.'

test('up-to-date is the only phase that says everything is up to date', () => {
  assert.equal(nothingToUpdateLine(app('up-to-date')), UP)
  for (const p of ['checking', 'manual', 'error', 'idle'] as const) assert.notEqual(nothingToUpdateLine(app(p)), UP, p)
})

test('checking says it is checking', () => {
  assert.equal(nothingToUpdateLine(app('checking')), 'Checking for updates…')
})

test('error shows the error text', () => {
  assert.match(nothingToUpdateLine(app('error', { error: 'network down' })), /network down/)
})

test('manual shows the reason for each kind', () => {
  assert.match(nothingToUpdateLine(app('manual', { manual: 'unpackaged' })), /development build/)
  assert.match(nothingToUpdateLine(app('manual', { manual: 'track' })), /Stable track/)
  assert.match(nothingToUpdateLine(app('manual', { manual: 'no-token' })), /No update feed/)
})

test('idle says it has not checked; every one of these phases offers no update', () => {
  assert.match(nothingToUpdateLine(app('idle')), /Not checked yet/)
  for (const p of ['checking', 'manual', 'error', 'idle', 'up-to-date'] as const) assert.equal(summarize(app(p), null).show, false, p)
})

test('the dialog uses the phase line for its empty state', () => {
  const src = readFileSync(new URL('../renderer/src/components/UpdateEverything.tsx', import.meta.url), 'utf8')
  assert.match(src, /!sum\.show && <p role="status">\{nothingToUpdateLine\(app\)\}/)
})
