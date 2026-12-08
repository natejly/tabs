import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clickConfirm, fmtBytes, fmtMem, fmtPct, resetCopy } from '../renderer/src/plugins/computer/boxes'

test('fmtBytes / fmtPct / fmtMem: dash when unknown', () => {
  assert.equal(fmtBytes(undefined), '—')
  assert.equal(fmtBytes(312e6), '312 MB')
  assert.equal(fmtBytes(1.5e9), '1.5 GB')
  assert.equal(fmtBytes(2048), '2 KB')
  assert.equal(fmtPct(undefined), '—')
  assert.equal(fmtPct(3.14), '3.1%')
  assert.equal(fmtPct(42.6), '43%')
  assert.equal(fmtMem(300e6, 2e9), '300 MB / 2.0 GB')
  assert.equal(fmtMem(300e6), '300 MB')
  assert.equal(fmtMem(), '—')
})

test('clickConfirm: first click arms, second acts, another kind re-arms', () => {
  assert.deepEqual(clickConfirm(null, 'reset'), { armed: 'reset', act: false })
  assert.deepEqual(clickConfirm('reset', 'reset'), { armed: null, act: true })
  assert.deepEqual(clickConfirm('update', 'reset'), { armed: 'reset', act: false })
})

test('resetCopy: snapshot restores; none wipes', () => {
  assert.deepEqual(resetCopy(undefined), { text: "No snapshot yet: Reset erases this computer's files and logins.", wipe: true })
  const r = resetCopy(Date.UTC(2026, 9, 25, 12))
  assert.equal(r.wipe, false)
  assert.match(r.text, /^Restores the last snapshot \(.+\)\. Anything since then is lost\.$/)
})
