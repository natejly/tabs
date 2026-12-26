import assert from 'node:assert/strict'
import { test } from 'node:test'
import { COMPONENTS, EXAMPLES, FUNCTIONS, parseBui, uiComponentsDoc, UI_GUIDE } from './index.js'

const doc = uiComponentsDoc()
const est = (s: string) => Math.ceil(s.length / 4)

test('every component and function is in the doc with a help line', () => {
  for (const [n, c] of Object.entries(COMPONENTS)) {
    assert.equal(c.name, n)
    assert.ok(c.help.length > 3, `${n} needs help`)
    assert.ok(doc.includes(`${n}(`) && doc.includes(c.help), n)
  }
  for (const [n, f] of Object.entries(FUNCTIONS)) assert.ok(f.doc.length > 3 && doc.includes(`@${f.sig} - ${f.doc}`), n)
  assert.ok(doc.includes('Slider(label, $var, min, max, step?)'))
})

test('token pins (chars / 4)', () => {
  console.log(`components doc: ${doc.length} chars = ${est(doc)} tokens; UI_GUIDE: ${UI_GUIDE.length} chars = ${est(UI_GUIDE)} tokens`)
  assert.ok(doc.length <= 9600, `doc is ${doc.length} chars`)
  assert.ok(UI_GUIDE.length <= 650, `guide is ${UI_GUIDE.length} chars`)
})

test('UI_GUIDE says when to draw, and names no search step', () => {
  assert.match(UI_GUIDE, /plain text is the default/)
  assert.match(UI_GUIDE, /ui_render[\s\S]*ui_components/)
  assert.doesNotMatch(UI_GUIDE, /tool_search/)
})

test('worked examples parse with zero warnings', () => {
  assert.equal(EXAMPLES.length, 4)
  for (const e of EXAMPLES) {
    assert.ok(doc.includes(e.src))
    const r = parseBui(e.src, { complete: true })
    assert.deepEqual(r.warnings, [], e.name)
    assert.ok(r.root, e.name)
  }
})

test('guide example parses', () => {
  const src = UI_GUIDE.split('\n').filter((l) => /^(\$|root|total)/.test(l)).join('\n')
  const r = parseBui(src, { complete: true })
  assert.deepEqual(r.warnings, [])
  assert.ok(r.root)
})

test('registry shape', () => {
  assert.equal(Object.keys(COMPONENTS).length, 28)
  assert.deepEqual(COMPONENTS.Slider.params.map((p) => [p.name, p.type, !!p.required]), [['label', 'string', true], ['bind', 'bind', true], ['min', 'number', true], ['max', 'number', true], ['step', 'number', false]])
  assert.deepEqual(COMPONENTS.Button.params[2].enum, ['primary', 'secondary', 'danger'])
  for (const c of Object.values(COMPONENTS)) for (const p of c.params) assert.ok(p.type, c.name)
})

test('parser validates against the registry by default', () => {
  const codes = (s: string) => parseBui(s).warnings.map((w) => w.code)
  assert.deepEqual(codes('root = Chart("scatter", [], [])'), ['bad-enum', 'missing-prop'])
  assert.deepEqual(codes('root = Slider("a", $x, 1)'), ['missing-prop'])
  assert.deepEqual(codes('root = Image("blob1", "alt")'), [])
})

test('Stat, Chart and Table take their new last arguments, and old specs still parse', () => {
  for (const s of ['root = Stat("a", 5, "USD")', 'root = Stat("a", 5, "USD", null, 4, "up")', 'root = Chart("bar", ["a"], [])', 'root = Chart("bar", ["a"], [], "Bank export, as of May")', 'root = Table([], [], "Ledger")']) assert.deepEqual(parseBui(s, { complete: true }).warnings, [], s)
  assert.match(doc, /set source on Chart and Table/)
})
