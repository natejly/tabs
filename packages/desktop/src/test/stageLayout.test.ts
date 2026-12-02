import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cycleLayout, layoutOf, nextLayout, stageGet, stageReset, toggleStage } from '../renderer/src/lib/stage'

const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) }

test('⌘⇧B cycles split, full, hidden; a narrow window has no split', () => {
  stageReset(); stageReset({ ...stageGet(), shown: true })
  assert.equal(layoutOf(stageGet()), 'split')
  cycleLayout(); assert.equal(layoutOf(stageGet()), 'full')
  cycleLayout(); assert.equal(layoutOf(stageGet()), 'hidden')
  cycleLayout(); assert.equal(layoutOf(stageGet()), 'split')
  cycleLayout(); cycleLayout(); assert.equal(layoutOf(stageGet()), 'hidden')
  cycleLayout(true); assert.equal(layoutOf(stageGet()), 'full', 'narrow: hidden goes to full')
  assert.deepEqual([nextLayout('hidden'), nextLayout('split'), nextLayout('full'), nextLayout('hidden', true), nextLayout('split', true)], ['split', 'full', 'hidden', 'full', 'hidden'])
})
test('⌘I hides the Stage and brings back the layout it had', () => {
  stageReset({ ...stageGet(), shown: true, full: false })
  toggleStage(); assert.equal(layoutOf(stageGet()), 'hidden')
  toggleStage(); assert.equal(layoutOf(stageGet()), 'split')
  cycleLayout(); assert.equal(layoutOf(stageGet()), 'full')
  toggleStage(); assert.equal(layoutOf(stageGet()), 'hidden')
  toggleStage(); assert.equal(layoutOf(stageGet()), 'full', 'full comes back as full')
})
