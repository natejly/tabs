import assert from 'node:assert/strict'
import { test } from 'node:test'

// Moving the mouse down the Library must not write a copy of every big file it passes: those wait for Option, the key the drag needs anyway.

const MB = 1024 ** 2
const staged: [string, { path: string }][] = []
Object.assign(globalThis, {
  window: {
    addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, location: { search: '' },
    desktop: {
      environment: { platform: 'darwin' },
      getServerConnection: async () => ({ url: 'http://x', token: 't' }),
      startDrag() {},
      stageDrag: async (_id: string, name: string, data: { path: string }) => { staged.push([name, data]); return true },
    },
  },
  fetch: async (input: string) => Response.json({ id: 'f', name: `${/\/api\/files\/(\w+)/.exec(String(input))![1]}.mov`, kind: 'other', size: 1, text: '', blobId: 'b' }),
})
const settle = () => new Promise((r) => setTimeout(r, 20))

test('a big file is copied for a drag only while Option is held, a very big one never, a small one as the pointer arrives', async () => {
  const { prepareDragOut } = await import('../renderer/src/lib/fileDragOut')
  for (let i = 0; i < 10; i++) prepareDragOut(`film${i}`, 5 * 1024 * MB, false)
  prepareDragOut('clip', 500 * MB, false)
  await settle()
  assert.equal(staged.length, 0, 'nothing is copied by moving the mouse')
  prepareDragOut('film0', 5 * 1024 * MB, true)
  prepareDragOut('clip', 500 * MB, true)
  prepareDragOut('clip', 500 * MB, true) // the pointer moves on over the same row
  prepareDragOut('photo', 5 * MB, false)
  await settle()
  assert.deepEqual(staged.map(([n]) => n).sort(), ['clip.mov', 'photo.mov'])
  assert.ok(staged.every(([, d]) => /^\/api\/files\/\w+\/blob$/.test(d.path)), 'as an address the app streams, never as bytes')
})
