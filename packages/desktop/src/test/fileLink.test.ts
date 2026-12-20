import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseFileLink } from '../shared/fileLink'
import { remoteEditorUrl, vscodeUrl } from '../main/openInEditor'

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
