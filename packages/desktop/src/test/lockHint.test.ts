import test from 'node:test'
import assert from 'node:assert/strict'
import { LOCK_HINT_MS, hintOn, lockHintStep, type LockHint } from '../renderer/src/lib/lockHint'

const off: LockHint = { fs: false, lock: false }

test('lock hint: pointer lock shows it until the timer, fullscreen until it ends', () => {
  assert.equal(hintOn(off), false)
  assert.equal(LOCK_HINT_MS, 4000)
  const l = lockHintStep(off, 'lock')
  assert.equal(hintOn(l), true)
  assert.equal(hintOn(lockHintStep(l, 'lock-end')), false)
  const f = lockHintStep(off, 'enter-fs')
  assert.equal(hintOn(lockHintStep(f, 'lock-end')), true, 'the lock timer must not hide a fullscreen hint')
  assert.equal(hintOn(lockHintStep(f, 'leave-fs')), false)
})

test('lock hint: leaving the page clears both', () => {
  assert.equal(hintOn(lockHintStep({ fs: true, lock: true }, 'navigate')), false)
})
