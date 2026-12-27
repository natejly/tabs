import assert from 'node:assert/strict'
import { test } from 'node:test'

// Save as, Reveal and drag-out of a Library file must hand over its real bytes, never the empty text of a row that has none.

const calls: string[] = []
const desk: { saved?: [string, number]; shown?: string; copied?: number; local: boolean } = { local: true }
const rows: Record<string, object> = {
  zip: { id: 'zip', name: 'photos.zip', kind: 'other', size: 5, text: '' },
  big: { id: 'big', name: 'report.pdf', kind: 'other', size: 200 * 1_048_576, text: '' },
  note: { id: 'note', name: 'a.md', kind: 'md', size: 4, text: '# hi' },
  empty: { id: 'empty', name: 'e.txt', kind: 'txt', size: 0, text: '' },
  pdf: { id: 'pdf', name: 'r.pdf', kind: 'pdf', size: 9, text: 'words', blobId: 'b1' },
}
Object.assign(globalThis, {
  window: {
    addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, location: { search: '' },
    desktop: {
      environment: { platform: 'linux' },
      getServerConnection: async () => ({ url: 'http://x', token: 't' }),
      saveDelivered: async (_id: string, name: string, data: ArrayBuffer) => { desk.saved = [name, data.byteLength]; return true },
      revealDelivered: async (_id: string, name: string, data?: ArrayBuffer) => { if (!name) return false; desk.copied = data!.byteLength; return true },
      revealPath: async (p: string) => { if (desk.local) desk.shown = p; return desk.local },
    },
  },
  fetch: async (input: string) => {
    const [, id, rest] = /\/api\/files\/(\w+)(\/\w+)?/.exec(String(input))!
    calls.push(`${id}${rest ?? ''}`)
    if (rest === '/blob') return new Response('BYTES')
    if (rest === '/location') return Response.json({ dir: '/lib', file: `/lib/${(rows[id!] as { name: string }).name}` })
    return Response.json(rows[id!])
  },
})

test('Save as: a file only the folder holds is saved with its bytes, not as 0 bytes', async () => {
  const { fileBytes, saveAs } = await import('../renderer/src/lib/delivered')
  await saveAs('zip')
  assert.deepEqual(desk.saved, ['photos.zip', 5])
  await saveAs('pdf')
  assert.deepEqual(desk.saved, ['r.pdf', 5])
  calls.length = 0
  assert.equal(new TextDecoder().decode((await fileBytes('note')).data), '# hi')
  assert.equal((await fileBytes('empty')).data.byteLength, 0, 'a file that is really empty stays empty')
  assert.ok(!calls.some((c) => c.endsWith('/blob')), 'text the row has is not fetched again')
})

test('Reveal: a file only the folder holds is shown there at any size; from another computer it is copied', async () => {
  const { reveal } = await import('../renderer/src/lib/delivered')
  assert.equal(await reveal('big'), true)
  assert.deepEqual([desk.shown, desk.copied], ['/lib/report.pdf', undefined])
  desk.local = false
  assert.equal(await reveal('zip'), true)
  assert.equal(desk.copied, 5)
  desk.shown = undefined; desk.local = true
  assert.equal(await reveal('note'), true)
  assert.deepEqual([desk.shown, desk.copied], [undefined, 4], 'a text file is still shown as a copy')
})
