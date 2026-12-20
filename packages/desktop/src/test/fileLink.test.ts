import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseFileLink } from '../shared/fileLink'
import { relativeTo } from '../shared/fileLink'
import { installedEditors, openInEditor, remoteEditorUrl, vscodeUrl } from '../main/openInEditor'
import { freeName } from '../main/fileOps'

test('reply file links: path, line and column forms; web and relative links are not files', () => {
  assert.deepEqual(parseFileLink('/a/b.ts#L12'), { path: '/a/b.ts', line: 12 })
  assert.deepEqual(parseFileLink('/a/b.ts#L12C3'), { path: '/a/b.ts', line: 12, column: 3 })
  assert.deepEqual(parseFileLink('/a/b.ts#L12-L20'), { path: '/a/b.ts', line: 12 })
  assert.deepEqual(parseFileLink('/a/b.ts:7:2'), { path: '/a/b.ts', line: 7, column: 2 })
  assert.deepEqual(parseFileLink('file:///a/My%20Dir/b.ts'), { path: '/a/My Dir/b.ts' })
  for (const h of ['https://x.com/a', 'src/a.ts', '//x/y', '#top', undefined]) assert.equal(parseFileLink(h), null)
})

test('editor goto and remote links', () => {
  assert.equal(vscodeUrl('/a/b.ts', { line: 3, column: 4 }), 'vscode://file/a/b.ts:3:4')
  assert.equal(remoteEditorUrl('vscode', 'box.local', '/w/a b.ts', { line: 2 }), 'vscode://vscode-remote/ssh-remote+box.local/w/a%20b.ts:2')
  assert.equal(remoteEditorUrl('zed', 'me@box', '/w'), 'zed://ssh/me@box/w')
  assert.equal(remoteEditorUrl('xcode', 'box', '/w'), null)
  assert.equal(remoteEditorUrl('vscode', 'bad host;', '/w'), null)
})

test('relative reply links resolve under the session folder and never climb out of it', () => {
  assert.deepEqual(parseFileLink('src/a.ts#L3', '/w/p'), { path: '/w/p/src/a.ts', line: 3 })
  assert.deepEqual(parseFileLink('./a.ts:4:2', '/w/p'), { path: '/w/p/a.ts', line: 4, column: 2 })
  assert.deepEqual(parseFileLink('a/../b.md', '/w/p'), { path: '/w/p/b.md' })
  for (const h of ['../x.ts', 'example.com', 'https://a.b/c.ts', 'mailto:a@b.c', 'www.x.org/a']) assert.equal(parseFileLink(h, '/w/p'), null)
  assert.equal(parseFileLink('src/a.ts'), null) // no folder known
  assert.equal(relativeTo('/w/p/src/a.ts', '/w/p'), 'src/a.ts')
  assert.equal(relativeTo('/w/pq/a.ts', '/w/p'), null)
})

test('JetBrains and Gateway links, installed editors, downloads never overwrite', async () => {
  assert.equal(remoteEditorUrl('pycharm', 'me@box', '/w/p'), 'jetbrains-gateway://connect#type=ssh&deploy=false&host=box&user=me&projectPath=%2Fw%2Fp&ideHint=PY')
  assert.equal(remoteEditorUrl('kiro', 'box', '/w/../x'), null)
  const have = new Set(['/Applications/Cursor.app', '/home/u/Applications/JetBrains Toolbox/PyCharm.app'])
  assert.deepEqual(installedEditors((p) => have.has(p), '/home/u'), ['cursor', 'pycharm'])
  const runs: string[][] = []
  const io = { exists: () => true, isDir: () => false, reveal() {}, openExternal: async () => {}, openPath: async () => '', openApp: async () => false, appDirs: ['/Applications'], run: async (b: string, a: string[]) => { runs.push([b, ...a]); return true } }
  assert.equal(await openInEditor('/a/b.py', io, 'pycharm', { line: 5, column: 2 }), 'default')
  assert.deepEqual(runs[0], ['/Applications/PyCharm.app/Contents/MacOS/pycharm', '--line', '5', '--column', '2', '/a/b.py'])
  assert.equal(freeName('/d', 'a.txt', (p) => p === '/d/a.txt'), '/d/a 2.txt')
})
