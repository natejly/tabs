import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openInEditor, vscodeUrl, type EditorIo } from './openInEditor'

const io = (o: Partial<EditorIo> & { log?: string[] } = {}): EditorIo => ({
  exists: () => true,
  openExternal: async (u) => { o.log?.push(`ext ${u}`) },
  openPath: async (f) => { o.log?.push(`path ${f}`); return '' },
  ...o,
})

test('vscode url encodes each segment but keeps the slashes', () => {
  assert.equal(vscodeUrl('/Users/me/My Files/a#b.ts'), 'vscode://file/Users/me/My%20Files/a%23b.ts')
})

test('opens in VS Code, falls back to the default app, refuses relative or missing paths', async () => {
  const log: string[] = []
  assert.equal(await openInEditor('/a/b.ts', io({ log })), 'vscode')
  assert.deepEqual(log, ['ext vscode://file/a/b.ts'])
  const log2: string[] = []
  assert.equal(await openInEditor('/a/b.ts', io({ log: log2, openExternal: async () => { throw new Error('no handler') } })), 'default')
  assert.deepEqual(log2, ['path /a/b.ts'])
  assert.equal(await openInEditor('/a/b.ts', io({ openExternal: async () => { throw new Error('x') }, openPath: async () => 'failed' })), false)
  assert.equal(await openInEditor('rel/b.ts', io()), false)
  assert.equal(await openInEditor('/missing', io({ exists: () => false })), false)
  assert.equal(await openInEditor(42, io()), false)
})
