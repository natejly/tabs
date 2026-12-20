import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openInEditor, vscodeUrl, type EditorIo } from './openInEditor'

const io = (o: Partial<EditorIo> & { log?: string[] } = {}): EditorIo => ({
  exists: () => true,
  isDir: () => false,
  reveal: (f) => { o.log?.push(`reveal ${f}`) },
  openExternal: async (u) => { o.log?.push(`ext ${u}`) },
  openPath: async (f) => { o.log?.push(`path ${f}`); return '' },
  openApp: async (a, f) => { o.log?.push(`app ${a} ${f}`); return true },
  ...o,
})

test('vscode url encodes each segment but keeps the slashes', () => {
  assert.equal(vscodeUrl('/Users/me/My Files/a#b.ts'), 'vscode://file/Users/me/My%20Files/a%23b.ts')
})

test('opens in VS Code, then Cursor; a file with no editor is revealed, never opened by the OS; a folder opens in Finder; refuses relative or missing paths', async () => {
  const log: string[] = []
  assert.equal(await openInEditor('/a/b.ts', io({ log })), 'vscode')
  assert.deepEqual(log, ['ext vscode://file/a/b.ts'])
  const log2: string[] = []
  assert.equal(await openInEditor('/a/b.ts', io({ log: log2, openExternal: async (u) => { if (u.startsWith('vscode')) throw new Error('no handler'); log2.push(`ext ${u}`) } })), 'cursor')
  assert.deepEqual(log2, ['ext cursor://file/a/b.ts'])
  const log3: string[] = []
  assert.equal(await openInEditor('/w/run.command', io({ log: log3, openExternal: async () => { throw new Error('no handler') } })), 'default')
  assert.deepEqual(log3, ['reveal /w/run.command']) // never `path /w/run.command`: that would run it
  const log4: string[] = []
  assert.equal(await openInEditor('/w', io({ log: log4, isDir: () => true, openExternal: async () => { throw new Error('x') } })), 'default')
  assert.deepEqual(log4, ['path /w'])
  assert.equal(await openInEditor('/w', io({ isDir: () => true, openExternal: async () => { throw new Error('x') }, openPath: async () => 'failed' })), false)
  assert.equal(await openInEditor('rel/b.ts', io()), false)
  assert.equal(await openInEditor('/missing', io({ exists: () => false })), false)
  assert.equal(await openInEditor(42, io()), false)
})

test('a named editor opens through `open -a` with its fixed app name; an unknown name falls back to the default order; a missing app is false', async () => {
  const log: string[] = []
  assert.equal(await openInEditor('/w', io({ log }), 'zed'), 'default')
  assert.deepEqual(log, ['app Zed /w'])
  const log2: string[] = []
  assert.equal(await openInEditor('/w', io({ log: log2 }), 'rm -rf'), 'vscode')
  assert.deepEqual(log2, ['ext vscode://file/w'])
  assert.equal(await openInEditor('/w', io({ openApp: async () => false }), 'cursor'), false)
})

test('terminal/xcode never get a file (its folder instead), finder reveals a file, paths outside the roots fail closed', async () => {
  const log: string[] = []
  assert.equal(await openInEditor('/w/run.command', io({ log }), 'terminal'), 'default')
  assert.equal(await openInEditor('/w/x.sh', io({ log }), 'xcode'), 'default')
  assert.equal(await openInEditor('/w/run.command', io({ log }), 'finder'), 'default')
  assert.deepEqual(log, ['app Terminal /w', 'app Xcode /w', 'reveal /w/run.command'])
  const log2: string[] = []
  assert.equal(await openInEditor('/w', io({ log: log2, isDir: () => true }), 'terminal'), 'default')
  assert.deepEqual(log2, ['app Terminal /w'])
  const log3: string[] = []
  assert.equal(await openInEditor('/etc/evil.command', io({ log: log3, roots: ['/w'] }), 'terminal'), false)
  assert.equal(await openInEditor('/w/../etc/x', io({ log: log3, roots: ['/w'] }), 'terminal'), false)
  assert.equal(await openInEditor('/w/sub/x', io({ log: log3, roots: ['/w'] }), 'terminal'), 'default')
  assert.deepEqual(log3, ['app Terminal /w/sub'])
})

test("the tree's Open hands the OS only data files, never a script or an app", async () => {
  const log: string[] = []
  assert.equal(await openInEditor('/w/a.pdf', io({ log }), 'default'), 'default')
  assert.equal(await openInEditor('/w/run.command', io({ log }), 'default'), false)
  assert.equal(await openInEditor('/w/tool', io({ log }), 'default'), false)
  assert.deepEqual(log, ['path /w/a.pdf'])
})
