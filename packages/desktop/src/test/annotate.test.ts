import assert from 'node:assert/strict'
import { test } from 'node:test'
import { annotationLine, annotationText, cropOf, eraseAt, strokeBox } from '../shared/annotate'
import { pageUpload } from '../renderer/src/lib/pageContext'

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h })

test('crop is the padded union, clipped to the page, null when empty', () => {
  assert.deepEqual(cropOf([box(100, 100, 50, 50), box(300, 200, 20, 20)], 16, 1000, 1000), box(84, 84, 252, 152))
  assert.deepEqual(cropOf([box(0, 0, 50, 50)], 16, 40, 1000), box(0, 0, 40, 66))
  assert.equal(cropOf([], 16, 100, 100), null)
  assert.equal(cropOf([box(500, 500, 10, 10)], 0, 100, 100), null)
})

test('erase drops the stroke near the point and the region containing it', () => {
  const s1 = [[0, 0], [10, 10]] as const, s2 = [[200, 200], [210, 210]] as const
  const r = eraseAt([s1, s2], [box(100, 100, 50, 50), box(0, 0, 5, 5)], 5, 5, 10)
  assert.deepEqual(r.strokes, [s2])
  assert.deepEqual(r.regions, [box(100, 100, 50, 50)])
  assert.deepEqual(strokeBox([[4, 9], [10, 2]]), box(4, 2, 6, 7))
})

test('the attachment carries the note, regions and marks, even with no picked element', () => {
  const a = { note: 'make this bigger', regions: [box(1, 2, 3, 4)], marks: [box(5, 6, 7, 8)], more: [] }
  assert.equal(annotationLine(a), '1 region, 1 mark')
  const t = annotationText(a)
  assert.match(t, /Owner's note: make this bigger/)
  assert.match(t, /Region 1: x 1, y 2, 3 x 4/)
  const up = pageUpload({ title: 'T', url: 'https://example.com/', annotation: a })!
  assert.match(up.file.body, /Freehand mark 1/)
})
