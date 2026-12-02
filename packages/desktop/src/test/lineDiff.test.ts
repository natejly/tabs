import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyOps, diffLines, diffStats, pairUp, toLines, withContext } from '../renderer/src/lib/lineDiff'

const sig = (a: string, b: string) => diffLines(a, b).map((o) => `${o.t}${o.text}`).join('|')

test('identical, empty and one-sided texts', () => {
  assert.equal(sig('a\nb', 'a\nb'), ' a| b')
  assert.equal(sig('', 'a\nb'), '+a|+b')
  assert.equal(sig('a\nb', ''), '-a|-b')
  assert.deepEqual(diffLines('', ''), [])
  assert.deepEqual(toLines('a\n'), ['a']) // a final newline is not a line
  assert.equal(sig('a\n', 'a'), ' a')
})

test('a replaced line, an insert and a delete are minimal and numbered on both sides', () => {
  assert.equal(sig('a\nb\nc', 'a\nB\nc'), ' a|-b|+B| c')
  assert.equal(sig('a\nc', 'a\nb\nc'), ' a|+b| c')
  assert.equal(sig('a\nb\nc', 'a\nc'), ' a|-b| c')
  const ops = diffLines('a\nb\nc', 'a\nB\nc\nd')
  assert.deepEqual(ops.map((o) => [o.a, o.b]), [[1, 1], [2, undefined], [undefined, 2], [3, 3], [undefined, 4]])
})

test('Myers finds the short script, not just any one (classic ABCABBA / CBABAC)', () => {
  const a = 'A\nB\nC\nA\nB\nB\nA', b = 'C\nB\nA\nB\nA\nC'
  const s = diffStats(diffLines(a, b))
  assert.equal(s.added + s.removed, 5) // D = 5
})

test('either side is rebuilt exactly from the ops (property check on random edits)', () => {
  let seed = 7
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
  for (let t = 0; t < 200; t++) {
    const a = Array.from({ length: rnd(25) }, () => String(rnd(6)))
    const b = a.filter(() => rnd(4) > 0).flatMap((x) => (rnd(5) === 0 ? [x, String(rnd(9))] : [x]))
    const ops = diffLines(a.join('\n'), b.join('\n'))
    assert.equal(applyOps(ops, 'old'), a.join('\n'))
    assert.equal(applyOps(ops, 'new'), b.join('\n'))
  }
})

test('a huge rewrite falls back to remove-all then add-all instead of stalling', () => {
  const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join('\n'), b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join('\n')
  const ops = diffLines(a, b)
  assert.deepEqual(diffStats(ops), { added: 3000, removed: 3000 })
  assert.equal(applyOps(ops, 'old'), a)
})

test('context collapses unchanged runs and keeps a count', () => {
  const a = Array.from({ length: 20 }, (_, i) => `l${i}`)
  const b = [...a]; b[10] = 'X'
  const rows = withContext(diffLines(a.join('\n'), b.join('\n')), 2)
  assert.deepEqual(rows[0], { t: 'skip', n: 8 })
  assert.equal(rows.filter((r) => r.t === '-' || r.t === '+').length, 2)
  assert.deepEqual(rows.at(-1), { t: 'skip', n: 7 })
  assert.deepEqual(withContext(diffLines('a', 'a')), [{ t: 'skip', n: 1 }])
})

test('side by side pairs a removal run with the additions after it', () => {
  const rows = withContext(diffLines('a\nb\nc\nd', 'a\nB1\nB2\nd'))
  const p = pairUp(rows)
  assert.deepEqual(p.map((x) => ('skip' in x ? 'skip' : `${x.l?.text ?? '_'}/${x.r?.text ?? '_'}`)), ['a/a', 'b/B1', 'c/B2', 'd/d'])
  const lone = pairUp(withContext(diffLines('a', 'a\nb')))
  assert.deepEqual(lone.map((x) => ('skip' in x ? 'skip' : `${x.l?.text ?? '_'}/${x.r?.text ?? '_'}`)), ['a/a', '_/b'])
})
