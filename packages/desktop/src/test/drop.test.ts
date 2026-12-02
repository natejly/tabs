import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chipState, dropFiles, hasLibraryDrag, retrying } from '../renderer/src/lib/drop'

const f = { name: 'a.pdf' } as File
const ev = (types: string[], defaultPrevented = false, files: File[] = [f]) => ({ defaultPrevented, dataTransfer: { types, files } })

test('dropFiles: files only; links, text, handled drops and empty events are ignored', () => {
  assert.deepEqual(dropFiles(ev(['Files'])), [f])
  assert.equal(dropFiles(ev(['text/uri-list', 'text/plain'])), null)
  assert.equal(dropFiles(ev(['text/plain'])), null)
  assert.equal(dropFiles(ev(['Files'], true)), null) // a nested zone already handled it: no double attach
  assert.equal(dropFiles({ defaultPrevented: false, dataTransfer: null }), null)
})

test('hasLibraryDrag: a Files-tree drag, not a Finder file, and not one a nested zone already took', () => {
  assert.equal(hasLibraryDrag(ev(['application/x-boathouse-file'])), true)
  assert.equal(hasLibraryDrag(ev(['Files'])), false)
  assert.equal(hasLibraryDrag(ev(['application/x-boathouse-file'], true)), false)
})

test('chips: uploading and failed block Send, ready does not; retry reopens only the failed chip', () => {
  assert.deepEqual(chipState([]), { uploading: false, failed: false, canSend: true })
  assert.equal(chipState([{ ref: 1 }]).canSend, true)
  assert.deepEqual(chipState([{ ref: 1 }, {}]), { uploading: true, failed: false, canSend: false })
  assert.deepEqual(chipState([{ ref: 1 }, { error: 'x' }]), { uploading: false, failed: true, canSend: false })
  const docs = [{ key: 'a', progress: 1, ref: 1 }, { key: 'b', progress: 0.4, error: 'boom' }, { key: 'c', progress: 0, error: 'z' }]
  const r = retrying(docs, 'b')
  assert.equal(r[1].error, undefined); assert.equal(r[1].progress, 0)
  assert.equal(r[2].error, 'z'); assert.equal(r[0], docs[0])
  assert.deepEqual(chipState(r), { uploading: true, failed: true, canSend: false })
  assert.equal(retrying(docs, 'a')[0], docs[0]) // not failed: untouched
})
