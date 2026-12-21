// LG-RAIL round 6: the Update dialog must not say "up to date" unless the check finished and found nothing.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { DesktopUpdateStatus } from '@boathouse/protocol'
import { setLocale } from '../shared/i18n'
import { nothingToUpdateLine, summarize, updateLine } from '../renderer/src/lib/updates'

const app = (phase: DesktopUpdateStatus['phase'], o: Partial<DesktopUpdateStatus> = {}): DesktopUpdateStatus => ({ phase, version: '1.0.0', channel: 'stable', ...o })
const UP = 'Everything is up to date.'

test('up-to-date is the only phase that says everything is up to date', () => {
  assert.equal(nothingToUpdateLine(app('up-to-date')), UP)
  for (const p of ['checking', 'manual', 'error', 'idle'] as const) assert.notEqual(nothingToUpdateLine(app(p)), UP, p)
})

test('with no status yet the dialog says it has not checked (round 7), never up to date', () => {
  assert.equal(nothingToUpdateLine(null), 'Not checked yet.')
  assert.notEqual(nothingToUpdateLine(null), UP)
})

test('every phase line goes through t() (round 7): in the pseudo-locale none is plain English', () => {
  setLocale('en-XA')
  try {
    const lines = [
      nothingToUpdateLine(null), nothingToUpdateLine(app('up-to-date')), nothingToUpdateLine(app('checking')), nothingToUpdateLine(app('idle')),
      nothingToUpdateLine(app('error', { error: 'network down' })),
      nothingToUpdateLine(app('manual', { manual: 'unpackaged' })), nothingToUpdateLine(app('manual', { manual: 'track' })), nothingToUpdateLine(app('manual', { manual: 'no-token' })),
      updateLine(null), updateLine(app('available', { next: '1.1.0' })), updateLine(app('downloading', { next: '1.1.0', percent: 40 })), updateLine(app('downloading', { next: '1.1.0' })),
      updateLine(app('ready', { next: '1.1.0' })), updateLine(app('error')),
    ]
    for (const l of lines) assert.match(l, /^\[.*\]$/s, `not translated: ${l}`)
    assert.match(nothingToUpdateLine(app('error', { error: 'network down' })), /network down/)
  } finally { setLocale('en') }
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
