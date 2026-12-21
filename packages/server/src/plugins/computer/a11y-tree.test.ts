import assert from 'node:assert/strict'
import { test } from 'node:test'
import { a11yEntry, forgetA11y, mergeLook, NOT_SEEN_TEXT, type A11yNode, type A11yWindow } from './a11y.js'

const node = (i: number, name: string): A11yNode => ({ id: `0/0.${i}`, role: 'push button', name, value: '', states: ['focusable'], rect: [10, 10 + i, 80, 30], actions: ['click'] })
const win = (title: string, active: boolean, nodes: A11yNode[]): A11yWindow => ({ id: `0/${title.length}`, app: 'app', title, active, a11y: nodes.length > 0, rect: [0, 0, 100, 100], nodes, user: 'bot' })
const many = (n: number, prefix = 'Button'): A11yNode[] => Array.from({ length: n }, (_, i) => node(i + 1, `${prefix} ${i} ${'x'.repeat(40)}`))
const tokens = (s: string): number => Math.ceil(s.length / 4)

test('mergeLook with a budget: the text fits, says what was left out, and numbers only what it shows', () => {
  forgetA11y('b1')
  const out = mergeLook('b1', [win('Files', true, many(200)), win('Other', false, many(200))], { first: 1, hasPageMap: false, budget: 600, text: true })
  assert.ok(tokens(out) <= 650, String(tokens(out)))
  assert.match(out, /\.\.\.\d+ more in "Files" \(call look with window= or query=\)/)
  assert.match(out, /\.\.\.\d+ more in "Other" \(call look with window= or query=\)/)
  const shown = out.split('\n').filter((l) => /^\[\d+\]/.test(l)).length
  assert.ok(shown > 0 && shown < 400)
  assert.ok(a11yEntry('b1', shown))
  assert.equal(a11yEntry('b1', shown + 1), undefined)
})

test('mergeLook with a budget: the focused window gets the larger share', () => {
  forgetA11y('b2')
  const out = mergeLook('b2', [win('Other', false, many(100)), win('Files', true, many(100))], { first: 1, hasPageMap: false, budget: 1000, text: true })
  const files = out.split('Window "Files" (focused):')[1]!.split('Window "Other"')[0]!
  const other = out.split('Window "Other":')[1]!
  assert.ok(files.split('\n').filter((l) => /^\[\d+\]/.test(l)).length > 2 * other.split('\n').filter((l) => /^\[\d+\]/.test(l)).length)
})

test('mergeLook without a budget is unchanged (no limit line, every node numbered)', () => {
  forgetA11y('b3')
  const out = mergeLook('b3', [win('Files', true, many(30))], { first: 1, hasPageMap: false })
  assert.ok(!out.includes('more in'))
  assert.equal(out.split('\n').filter((l) => /^\[\d+\]/.test(l)).length, 30)
})

test('mergeLook in text mode: a window with no tree prints exactly one plain sentence, never an empty entry', () => {
  forgetA11y('b4')
  const out = mergeLook('b4', [win('xterm', true, [])], { first: 1, hasPageMap: false, text: true })
  assert.equal(out, `Look #1\nWindow "xterm" (focused): ${NOT_SEEN_TEXT}`)
  assert.match(NOT_SEEN_TEXT, /box_shell/)
  forgetA11y('b5')
  const uncovered = mergeLook('b5', [], { first: 1, hasPageMap: false, text: true, activeTitle: 'Game' })
  assert.equal(uncovered, `Look #1\nWindow "Game" (focused): ${NOT_SEEN_TEXT}`)
})

test('mergeLook: window= and query= narrow the look', () => {
  forgetA11y('b6')
  const wins = [win('Files', true, [node(1, 'Open'), node(2, 'Save as')]), win('Notes', false, [node(1, 'Open note'), node(2, 'Delete')])]
  const byWindow = mergeLook('b6', wins, { first: 1, hasPageMap: false, window: 'notes' })
  assert.ok(!byWindow.includes('Files') && byWindow.includes('"Delete"'))
  const byQuery = mergeLook('b6', wins, { first: 1, hasPageMap: false, query: 'open' })
  assert.match(byQuery, /\[1\] push button "Open"/)
  assert.match(byQuery, /\[2\] push button "Open note"/)
  assert.ok(!byQuery.includes('Delete') && !byQuery.includes('Save as'))
})
