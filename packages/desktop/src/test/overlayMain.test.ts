import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_OVERLAY_SETTINGS } from '@boathouse/protocol'
import { keepBottomRight, overlayBounds, overlayWithDefaults, protectionFor, validateOverlayPatch } from '../main/overlayLogic'

const wa = { x: 0, y: 25, width: 1440, height: 875 }
test('overlayBounds is bottom-right with margin and clamps to a small work area', () => {
  assert.deepEqual(overlayBounds(wa, { width: 420, height: 440 }), { x: 996, y: 436, width: 420, height: 440 })
  assert.deepEqual(overlayBounds({ x: 10, y: 20, width: 300, height: 200 }, { width: 420, height: 440 }), { x: 10, y: 20, width: 420, height: 440 })
})
test('keepBottomRight keeps the corner across compact and expanded', () => {
  const e = overlayBounds(wa, { width: 420, height: 440 })
  const c = keepBottomRight(e, { width: 420, height: 96 })
  assert.equal(c.x + c.width, e.x + e.width)
  assert.equal(c.y + c.height, e.y + e.height)
  assert.deepEqual(keepBottomRight(c, { width: 420, height: 440 }), e)
})
test('overlay settings fall back per key and patches validate', () => {
  assert.deepEqual(overlayWithDefaults(undefined), DEFAULT_OVERLAY_SETTINGS)
  assert.deepEqual(overlayWithDefaults({ say: 'Alt+X', screen: 'nope', toggle: 5 }), { ...DEFAULT_OVERLAY_SETTINGS, say: 'Alt+X' })
  assert.deepEqual(validateOverlayPatch({ say: 'Alt+X' }), { patch: { say: 'Alt+X' } })
  assert.ok('error' in validateOverlayPatch({ say: 'X' }))
  assert.ok('error' in validateOverlayPatch({ bogus: 'Alt+X' }))
  assert.ok('error' in validateOverlayPatch(null))
})
test('hideFromShare is off by default, persists only when true, and drives content protection', () => {
  assert.equal(DEFAULT_OVERLAY_SETTINGS.hideFromShare, false)
  assert.equal(overlayWithDefaults(undefined).hideFromShare, false)
  assert.equal(overlayWithDefaults({ hideFromShare: 'yes' }).hideFromShare, false)
  assert.equal(overlayWithDefaults({ hideFromShare: true }).hideFromShare, true)
  assert.deepEqual(validateOverlayPatch({ hideFromShare: true }), { patch: { hideFromShare: true } })
  assert.ok('error' in validateOverlayPatch({ hideFromShare: 'on' }))
  assert.equal(protectionFor(overlayWithDefaults(undefined)), false)
  assert.equal(protectionFor({ hideFromShare: true }), true)
})
