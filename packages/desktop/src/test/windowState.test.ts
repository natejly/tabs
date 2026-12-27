import assert from 'node:assert/strict'
import test from 'node:test'
import { windowAway } from '../renderer/src/lib/windowState'
import { keepLast } from '../shared/keepLast'

test('windowAway: a click into a web page keeps the app awake, another app in front does not', () => {
  assert.equal(windowAway(false, false, true), false, 'the page has the DOM focus, but this is still the window in use')
  assert.equal(windowAway(false, true, false), true, 'main says another window is in front')
  assert.equal(windowAway(true, true, true), true, 'minimized or covered')
})

test('windowAway: until main has said, the DOM focus decides', () => {
  assert.equal(windowAway(false, true), false)
  assert.equal(windowAway(false, false), true)
})

test('keepLast: main says whether the window is in front as the page loads, before the app listens; a late listener still hears it', () => {
  const subs = new Set<(v: boolean) => void>()
  const on = keepLast<boolean>((fn) => { subs.add(fn); return () => { subs.delete(fn) } })
  const heard: string[] = []
  on((v) => heard.push(`early ${v}`))()
  assert.equal(heard.length, 0, 'nothing was said yet')
  for (const fn of subs) fn(true)
  const off = on((v) => heard.push(`first ${v}`))
  assert.deepEqual(heard, ['first true'])
  for (const fn of subs) fn(false)
  off()
  for (const fn of subs) fn(true)
  on((v) => heard.push(`again ${v}`)) // the app mounts once more (a language change)
  assert.deepEqual(heard, ['first true', 'first false', 'again true'])
})
