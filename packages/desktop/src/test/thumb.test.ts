import assert from 'node:assert/strict'
import { test } from 'node:test'
import { imageType, kindIcon, thumbMode } from '../renderer/src/lib/thumb'

test('thumbMode: images and PDFs get pictures, text its crop, everything else an icon', () => {
  assert.equal(thumbMode('image'), 'image')
  assert.equal(thumbMode('pdf'), 'pdf')
  for (const k of ['md', 'txt', 'json']) assert.equal(thumbMode(k), 'text')
  for (const k of ['docx', 'xlsx', 'csv', 'other', undefined]) assert.equal(thumbMode(k), 'icon')
})

test('kindIcon never returns nothing; imageType only passes real image types', () => {
  assert.equal(kindIcon('xlsx'), 'sheet')
  assert.equal(kindIcon('image'), 'image')
  assert.equal(kindIcon('pdf'), 'file')
  assert.equal(kindIcon(undefined), 'file')
  assert.equal(imageType('image/png'), 'image/png')
  assert.equal(imageType('image/svg+xml'), undefined)
  assert.equal(imageType(undefined), undefined)
})
