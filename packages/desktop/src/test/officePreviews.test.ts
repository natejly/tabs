import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cellAddress } from '../renderer/src/lib/sheet'
import { slideBlocks } from '../renderer/src/lib/slides'
import { hasQuickLook, kindIcon } from '../renderer/src/lib/thumb'
import { kindOfName, viewerFor } from '../renderer/src/lib/uploads'

test('viewerFor picks the office viewers', () => {
  assert.equal(viewerFor('pptx'), 'slides')
  assert.equal(viewerFor('docx'), 'docx')
  assert.equal(viewerFor('xlsx'), 'sheet')
  assert.equal(viewerFor('text'), 'text')
  assert.equal(kindOfName('Deck.PPTX'), 'pptx')
})

test('cellAddress is A1 style', () => {
  assert.equal(cellAddress(0, 0), 'A1')
  assert.equal(cellAddress(2, 1), 'B3')
  assert.equal(cellAddress(9, 25), 'Z10')
  assert.equal(cellAddress(0, 26), 'AA1')
  assert.equal(cellAddress(0, 27), 'AB1')
  assert.equal(cellAddress(0, 701), 'ZZ1')
  assert.equal(cellAddress(0, 702), 'AAA1')
})

test('slideBlocks groups tab rows into tables', () => {
  assert.deepEqual(slideBlocks(['Intro', 'a\tb', 'c\td', 'Outro', 'x\ty']), [{ p: 'Intro' }, { table: [['a', 'b'], ['c', 'd']] }, { p: 'Outro' }, { table: [['x', 'y']] }])
  assert.deepEqual(slideBlocks([]), [])
})

test('office kinds: icon and Quick Look eligibility', () => {
  assert.equal(kindIcon('pptx'), 'slides')
  assert.ok(hasQuickLook('docx') && hasQuickLook('pptx') && hasQuickLook('xlsx') && hasQuickLook('pdf'))
  assert.ok(!hasQuickLook('csv') && !hasQuickLook(undefined))
})
