import assert from 'node:assert/strict'
import test from 'node:test'
import { addSplit, cycle, groupLabel, reconcile, shellLabel } from '../renderer/src/plugins/claude-code/tab/termGroups'
import { findInRows, pickMatch } from '../renderer/src/plugins/coding/termFind'
import { isTermFindKey, termCmdKey, termPromptKey } from '../renderer/src/plugins/coding/termKeys'
import { absPath, findLinks } from '../renderer/src/plugins/coding/termLinks'

const k = (o: Partial<{ key: string; code: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }>) => ({ key: '', code: '', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...o })

test('links: URLs lose trailing punctuation, paths carry their line and column', () => {
  const l = findLinks('see https://example.com/a?b=1, and src/app.ts:12:5 plus ./x/y.go(7,3) in File "/tmp/a.py", line 9; v1.2.3 is not a path; main.rs alone neither')
  assert.deepEqual(l.map((x) => [x.kind, x.text]), [['url', 'https://example.com/a?b=1'], ['path', 'src/app.ts:12:5'], ['path', './x/y.go(7,3)'], ['path', '/tmp/a.py']])
  assert.deepEqual([l[1]!.path, l[1]!.line, l[1]!.col], ['src/app.ts', 12, 5])
  assert.deepEqual([l[2]!.line, l[2]!.col, l[3]!.line], [7, 3, 9])
  assert.equal(findLinks('see https://a.dev/x/y.ts').length, 1) // a URL's own path is not a second link
  assert.equal(findLinks('cat ~/my\\ docs/notes.md')[0]?.path, '~/my\\ docs/notes.md')
})

test('links: paths resolve against the terminal folder, home and file://', () => {
  assert.equal(absPath('../b/c.ts', '/w/a', '/Users/me'), '/w/b/c.ts')
  assert.equal(absPath('~/x.ts', '/w', '/Users/me'), '/Users/me/x.ts')
  assert.equal(absPath('file:///etc/a\\ b.txt', undefined, undefined), '/etc/a b.txt')
  assert.equal(absPath('x.ts', undefined, undefined), null)
})

test('find: matches per row, the search starts at the newest and steps with wrap-around', () => {
  const m = findInRows(['Error one', 'ok', 'an error and ERROR'], 'error')
  assert.deepEqual(m.map((x) => [x.row, x.col]), [[0, 0], [2, 3], [2, 13]])
  assert.equal(pickMatch(3, -1, 'newest'), 2)
  assert.equal(pickMatch(3, 2, 'next'), 0)
  assert.equal(pickMatch(3, 0, 'prev'), 2)
  assert.equal(pickMatch(3, 5, 'keep'), 2)
  assert.equal(pickMatch(0, -1, 'newest'), -1)
})

test('prompt keys: Mac chords edit the line, nothing else is taken', () => {
  assert.deepEqual(termPromptKey(k({ code: 'ArrowLeft', altKey: true }), true), { send: '\x1bb' })
  assert.deepEqual(termPromptKey(k({ code: 'ArrowRight', metaKey: true }), true), { send: '\x05' })
  assert.deepEqual(termPromptKey(k({ code: 'Backspace', metaKey: true }), true), { send: '\x15' })
  assert.equal(termPromptKey(k({ key: 'k', code: 'KeyK', metaKey: true }), true)?.clear, true)
  assert.equal(termPromptKey(k({ code: 'ArrowLeft', altKey: true }), false), null)
  assert.equal(isTermFindKey(k({ key: 'f', code: 'KeyF', metaKey: true }), true), true)
  assert.equal(isTermFindKey(k({ key: 'f', code: 'KeyF', ctrlKey: true }), false), false) // Ctrl+F stays the shell's
  assert.equal(termCmdKey(k({ key: 'd', code: 'KeyD', metaKey: true }), true), 'split')
  assert.equal(termCmdKey(k({ key: 'D', code: 'KeyD', metaKey: true, shiftKey: true }), true), 'stack')
  assert.equal(termCmdKey(k({ code: 'BracketRight', metaKey: true, shiftKey: true }), true), 'next')
  assert.equal(termCmdKey(k({ key: 'n', code: 'KeyN', ctrlKey: true }), false), null)
})

test('groups: up to four share a pane, the layout follows the shells that exist', () => {
  let g = reconcile([], ['a', 'b'])
  g = addSplit(g, 'a', 'c', 'stack')
  assert.deepEqual(g.map((x) => [x.ids, groupLabel(x)]), [[['a', 'c'], 'Stacked'], [['b'], 'Single']])
  for (const id of ['d', 'e']) g = addSplit(g, 'a', id, 'side')
  g = addSplit(g, 'a', 'f', 'side') // a fifth one stands alone
  assert.deepEqual(g.map((x) => x.ids.length), [4, 1, 1])
  assert.deepEqual(reconcile(g, ['a', 'f']).map((x) => x.ids), [['a'], ['f']])
  assert.equal(cycle(['a', 'b', 'c'], 'c', 1), 'a')
  assert.equal(cycle(['a'], 'a', -1), 'a')
  assert.equal(shellLabel({ title: 'Shell 1', running: 'vite' }), 'vite')
})
