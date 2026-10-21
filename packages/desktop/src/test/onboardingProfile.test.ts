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
