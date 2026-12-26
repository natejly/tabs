import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { DISCARD_MS, barHeld, discardable, frontSite, isLoaded, loadSite, loadedSites, activeSite, resetWorkspaces, unloadSite, noteBot, lastBotId } from '../renderer/src/lib/pinnedWorkspace'

beforeEach(() => resetWorkspaces())

test('a workspace loads lazily: nothing is loaded until it is opened, and fronting one loads only it', () => {
  assert.deepEqual(loadedSites(), [])
  frontSite('a')
  assert.equal(activeSite(), 'a')
  assert.deepEqual(loadedSites(), ['a'])
  loadSite('b') // loaded in the background (Ask a Bot) without coming to the front
  assert.equal(activeSite(), 'a')
  assert.ok(isLoaded('b') && !isLoaded('c'))
  unloadSite('a')
  assert.equal(activeSite(), null)
  assert.deepEqual(loadedSites(), ['b'])
})

test('idle discard: only a workspace that is behind, idle long enough, with no form input and no audio', () => {
  const base = { id: 'a', active: 'b', idleMs: DISCARD_MS, dirty: false, audible: false }
  assert.equal(discardable(base), true)
  assert.equal(discardable({ ...base, active: 'a' }), false)
  assert.equal(discardable({ ...base, idleMs: DISCARD_MS - 1 }), false)
  assert.equal(discardable({ ...base, dirty: true }), false)
  assert.equal(discardable({ ...base, audible: true }), false)
})

test('the last Bot workspace is remembered for links out of a pinned site', () => {
  noteBot('bot1'); noteBot(null); noteBot('bot2')
  assert.equal(lastBotId(), 'bot2')
})

test('a pinned site has no toolbar: it stays only while the owner is in it, and a navigation takes it away unless an address is being typed', () => {
  const base = { on: true, focus: null, menuOpen: false } as const
  assert.equal(barHeld(base), false, 'nothing holds it: hidden')
  assert.equal(barHeld({ ...base, focus: 'address' }), true, '⌘L put the cursor in the address')
  assert.equal(barHeld({ ...base, focus: 'control' }), true)
  assert.equal(barHeld({ ...base, menuOpen: true }), true, 'an open menu holds focus outside the bar')
  assert.equal(barHeld({ ...base, focus: 'address', on: false }), false, 'a parked workspace never shows it')
  assert.equal(barHeld({ ...base, focus: 'control', menuOpen: true, navigated: true }), false)
  assert.equal(barHeld({ ...base, focus: 'address', navigated: true }), true, 'what is being typed is kept')
  assert.equal(barHeld({ ...base, navigated: true }), false)
})
