// Review 3 blocker: a ghost taller than the editor's visible box is cut at a whole row with an ellipsis, never mid-row.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clipGhost, type ClipEl } from '../renderer/src/plugins/inline-complete/ghostClip'

/** A piece that wraps at `cols` characters per row, 10px per row, starting at `top`. */
function piece(text: string, top: number, cols = 10): ClipEl & { shown: () => string } {
  const el = {
    textContent: text as string | null,
    style: { display: '' },
    getClientRects() {
      if (el.style.display === 'none') return []
      const rows = Math.max(1, Math.ceil((el.textContent ?? '').length / cols))
      return [{ top, bottom: top + rows * 10 }]
    },
    shown: () => (el.style.display === 'none' ? '' : el.textContent ?? ''),
  }
  return el
}

test('everything fits: nothing changes', () => {
  const a = piece('hello', 0)
  const b = piece('world', 10)
  clipGhost([a, b], 100)
  assert.equal(a.shown(), 'hello'); assert.equal(b.shown(), 'world')
})

test('overflow: the first piece that does not fit is truncated with an ellipsis, later pieces are hidden', () => {
  const a = piece('first', 0)
  const b = piece('x'.repeat(50), 10) // 5 rows: bottom 60
  const c = piece('last', 60)
  clipGhost([a, b, c], 30)
  assert.equal(a.shown(), 'first')
  assert.ok(b.shown().endsWith('…') && b.shown().length <= 20, b.shown())
  assert.equal(c.shown(), '')
  assert.ok(b.getClientRects()[0].bottom <= 30)
})

test('a piece that starts below the limit is hidden entirely', () => {
  const a = piece('below', 40)
  clipGhost([a], 30)
  assert.equal(a.shown(), '')
})

test('growing the box restores the full text', () => {
  const b = piece('x'.repeat(50), 0)
  clipGhost([b], 20)
  assert.notEqual(b.shown(), 'x'.repeat(50))
  clipGhost([b], 200)
  assert.equal(b.shown(), 'x'.repeat(50))
})
