import assert from 'node:assert/strict'
import test from 'node:test'
import { FIELD_MAX, newNotes, ownerNotes, parseOwnerNotes } from '../renderer/src/components/onboarding/profile'

test('ownerNotes: only filled fields, one labelled line each', () => {
  assert.deepEqual(ownerNotes({ name: '', basedIn: '', does: '' }), [])
  assert.deepEqual(ownerNotes({ name: ' Nate ', basedIn: 'Lisbon', does: 'product designer' }), ['Name: Nate', 'Based in: Lisbon', 'Does: product designer'])
  assert.deepEqual(ownerNotes({ name: 'Nate', basedIn: '', does: '' }), ['Name: Nate'])
})

test('ownerNotes: over-long fields are cut to FIELD_MAX and stay under 280 bytes', () => {
  const [n] = ownerNotes({ name: 'é'.repeat(500), basedIn: '', does: '' })
  assert.ok(n!.length <= 'Name: '.length + FIELD_MAX)
  assert.ok(new TextEncoder().encode(n).length <= 280)
})

test('parseOwnerNotes round-trips and ignores other lines', () => {
  const d = { name: 'Nate', basedIn: 'Lisbon', does: 'designer' }
  assert.deepEqual(parseOwnerNotes([...ownerNotes(d), 'Likes tea']), d)
  assert.deepEqual(parseOwnerNotes([]), { name: '', basedIn: '', does: '' })
})

test('newNotes skips what is already stored (replay never duplicates)', () => {
  const have = ['Name: Nate', 'Likes tea']
  assert.deepEqual(newNotes({ name: 'Nate', basedIn: 'Lisbon', does: '' }, have), ['Based in: Lisbon'])
})

test('ownerNotes: 4-byte emoji fields stay under 280 bytes and are never cut mid-character', () => {
  for (const ch of ['😀', '𠮷', 'é']) {
    const [n] = ownerNotes({ name: ch.repeat(500), basedIn: '', does: '' })
    assert.ok(Buffer.byteLength(n!) <= 280, ch)
    assert.doesNotMatch(n!, /[\ud800-\udbff]$/)
    assert.equal(n!, n!.normalize()) // no lone surrogate survives a round-trip
    assert.equal(new TextDecoder().decode(new TextEncoder().encode(n)), n)
  }
})

test('ownerNotes: pasted newlines and tabs collapse so the note is one line', () => {
  assert.deepEqual(ownerNotes({ name: 'Ada\nLovelace\t', basedIn: ' \n ', does: 'a\r\nb' }), ['Name: Ada Lovelace', 'Does: a b'])
})

test('parseOwnerNotes: label with empty value prefills empty; first match wins', () => {
  assert.deepEqual(parseOwnerNotes(['Name: ', 'Name: B']), { name: '', basedIn: '', does: '' })
  assert.equal(parseOwnerNotes(['Name: A', 'Name: B']).name, 'A')
})

test('ownerNotes: 3-byte CJK and odd-offset surrogates fit 280 bytes without splitting a pair', () => {
  for (const v of ['日本語'.repeat(100), 'a' + '😀'.repeat(100)]) {
    const [n] = ownerNotes({ name: '', basedIn: '', does: v })
    assert.ok(Buffer.byteLength(n!) <= 280)
    assert.doesNotMatch(n!, /[\ud800-\udbff]$/)
  }
})
