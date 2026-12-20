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

test('style tweaks: checked values only, one entry per property, locked side, attachment lines', async () => {
  const { cleanStyleValue, recordChange, rgbToHex, lockedSide } = await import('../shared/styleTweak')
  assert.equal(cleanStyleValue('font-size', '18px'), '18px')
  assert.equal(cleanStyleValue('padding', '4px 8px'), '4px 8px')
  assert.equal(cleanStyleValue('background-color', 'url(https://x/y)'), null)
  assert.equal(cleanStyleValue('width', '10px; color: red'), null)
  assert.equal(cleanStyleValue('behavior', '1'), null)
  assert.equal(cleanStyleValue('opacity', '1.5'), null)
  assert.equal(cleanStyleValue('font-weight', '700'), '700')
  assert.equal(rgbToHex('rgb(10, 20, 30)'), '#0a141e')
  assert.equal(rgbToHex('rgba(0, 0, 0, 0)'), null)
  assert.equal(lockedSide(100, 50, 200), 100)
  const a = recordChange([], { selector: '#a', property: 'color', previous: 'red', value: 'blue' })
  const b = recordChange(a, { selector: '#a', property: 'color', previous: 'blue', value: 'green' })
  assert.deepEqual(b, [{ selector: '#a', property: 'color', previous: 'red', value: 'green' }])
  assert.deepEqual(recordChange(b, { selector: '#a', property: 'color', previous: 'green', value: 'red' }), [])
  const ann = { note: '', regions: [], marks: [], more: [], styles: b }
  assert.equal(annotationLine(ann), '1 style change')
  assert.match(annotationText(ann), /Style change on #a: color was red, now green/)
})
