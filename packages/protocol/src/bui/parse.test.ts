import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fallbackText, isEl, MAX_DEPTH, MAX_NODES, MAX_STATEMENTS, MAX_STRING, parseBui, type BuiParse, type Expr } from './index.js'
import { TEST_FNS, TEST_REGISTRY } from './testregistry.js'

const dir = new URL('./fixtures/', import.meta.url)
const fixtures = readdirSync(dir).filter((f) => f.endsWith('.bui')).sort().map((f) => ({ f, src: readFileSync(new URL(f, dir), 'utf8') }))
const opts = { registry: TEST_REGISTRY, fns: TEST_FNS }
const P = (src: string, complete = false) => parseBui(src, { ...opts, complete })
const codes = (r: BuiParse) => r.warnings.map((w) => w.code)

/** Visit every node; throws on malformed shapes. */
function walk(e: Expr, n = { c: 0 }): number {
  if (++n.c > 100_000) throw new Error('walk too big')
  if (isEl(e)) { for (const v of Object.values(e.props)) walk(v, n); return n.c }
  switch (e.k) {
    case 'Arr': e.els.forEach((x) => walk(x, n)); break
    case 'Obj': e.entries.forEach(([, x]) => walk(x, n)); break
    case 'BinOp': walk(e.left, n); walk(e.right, n); break
    case 'UnaryOp': walk(e.operand, n); break
    case 'Ternary': walk(e.cond, n); walk(e.then, n); walk(e.else, n); break
    case 'Member': walk(e.obj, n); break
    case 'Index': walk(e.obj, n); walk(e.index, n); break
    case 'Comp': e.args.forEach((x) => walk(x, n)); break
  }
  return n.c
}

test('every fixture parses with a root', () => {
  for (const { f, src } of fixtures) {
    const r = P(src, true)
    if (f.startsWith('12-')) continue
    assert.ok(r.root, f)
    walk(r.root)
    if (!f.startsWith('11-')) assert.deepEqual(codes(r), [], f)
  }
})

test('refs are inlined and keyed; forward refs work', () => {
  const r = P(fixtures[0].src, true)
  const kids = (r.root!.props.children as any).els
  assert.deepEqual(kids.map((k: any) => [k.name, k.key]), [['Heading', 'title'], ['Text', 'body']])
  assert.equal(r.root!.key, 'root')
  const f = P(fixtures.find((x) => x.f.startsWith('09-'))!.src, true)
  assert.deepEqual((f.root!.props.children as any).els.map((k: any) => k.key), ['a', 'b', 'c'])
  assert.deepEqual((f.root!.props.children as any).els[1].props.text, { k: 'Str', v: 'ok' })
})

test('states, positional props, expressions', () => {
  const r = P(fixtures.find((x) => x.f.startsWith('02-'))!.src, true)
  assert.deepEqual(r.states, { nights: 3, rate: 120, food: 40 })
  const stat = ((r.root!.props.children as any).els[2]) as any
  assert.equal(stat.props.value.k, 'BinOp')
  assert.deepEqual(stat.props.value.left, { k: 'StateRef', n: 'nights' })
  const t = P('root = Text($a ? "x" : -1 + 2 * 3)\n$a = true').root!.props.text as any
  assert.equal(t.k, 'Ternary'); assert.equal(t.else.op, '+'); assert.equal(t.else.right.op, '*')
})

test('streaming: unresolved refs, partial nodes, incomplete', () => {
  const r = P('root = Stack([a, Text("hel')
  assert.equal(r.incomplete, true); assert.deepEqual(r.unresolved, ['a'])
  assert.equal(r.root!.partial, true)
  const els = (r.root!.props.children as any).els
  assert.deepEqual(els[0], { k: 'Ref', n: 'a' }); assert.equal(els[1].partial, true)
  assert.equal(P('root = Stack([a])').incomplete, false)
  assert.equal(P('a = Text("x")').root, null)
  // partial component may lack required props instead of being dropped
  assert.equal(P('root = Button("go"').root!.partial, true)
  assert.deepEqual(codes(P('root = Button("go")', true)), ['missing-prop'])
})

test('every prefix of every fixture parses without throwing', () => {
  for (const { f, src } of fixtures)
    for (let i = 0; i <= src.length; i++)
      for (const complete of [false, true]) {
        const r = P(src.slice(0, i), complete)
        if (r.root) assert.ok(walk(r.root) > 0, `${f}@${i}`)
        assert.ok(r.warnings.length <= 50)
      }
})

test('garbage never throws', () => {
  for (const s of ['', '=', 'root =', 'root = (', 'root = )))', 'root = Stack(', '$ = 1', '@', 'root = {a', 'root = [[[[', 'root = a ? b', 'root = a ? b :', '"', 'root = "\\', 'x = 1 +', 'root = data.', 'root = data[', '\u0000\u0001']) { P(s); P(s, true) }
  const deep = 'root = ' + '('.repeat(60_000)
  assert.ok(codes(P(deep)).includes('limit'))
  P('root = ' + '-'.repeat(60_000) + '1'); P('root = ' + '['.repeat(60_000))
})

test('limits', () => {
  assert.ok(codes(P('root = Text("' + 'x'.repeat(70_000) + '")')).includes('limit'))
  const long = P('root = Text("' + 'x'.repeat(5000) + '")')
  assert.equal(((long.root!.props.text) as any).v.length, MAX_STRING)
  const many = Array.from({ length: MAX_STATEMENTS + 50 }, (_, i) => `s${i} = Text("t")`).join('\n') + '\nroot = Stack([s0])'
  const m = P(many); assert.equal(m.stats.statements, MAX_STATEMENTS); assert.ok(codes(m).includes('limit')); assert.equal(m.root, null)
  const big = P(`root = Stack([${Array.from({ length: 2000 }, () => 'Text("x")').join(',')}])`)
  assert.ok(big.stats.nodes <= MAX_NODES); assert.ok(codes(big).includes('limit'))
  assert.ok((big.root!.props.children as any).els.length < 2000)
  let nest = 'Text("x")'
  for (let i = 0; i < 20; i++) nest = `Stack([${nest}])`
  const dp = P('root = ' + nest); assert.ok(dp.stats.depth <= MAX_DEPTH); assert.ok(codes(dp).includes('limit'))
  // exponential fan-out through shared refs stays bounded
  const dag = Array.from({ length: 40 }, (_, i) => `n${i} = [n${i + 1}, n${i + 1}]`).join('\n') + '\nn40 = Text("x")\nroot = Stack([n0])'
  const t0 = Date.now(); const d = P(dag); assert.ok(Date.now() - t0 < 500); assert.ok(d.stats.nodes <= MAX_NODES)
})

test('cycles are rejected', () => {
  const r = P('a = Stack([b])\nb = Stack([a])\nroot = Stack([a])')
  assert.ok(codes(r).includes('cycle')); assert.ok(r.root); walk(r.root)
  assert.ok(codes(P('root = Stack([root])')).includes('cycle'))
  assert.ok(codes(P('x = x + 1\nroot = Text(x)')).includes('cycle'))
})

test('unknown / disallowed things are dropped with warnings', () => {
  const r = P('root = Stack([Nope("x"), Text("kept"), Text(@Evil("x")), Query("sql"), Text(@Run(1)), Txt("a")])')
  assert.deepEqual(codes(r).sort(), ['disallowed', 'disallowed', 'missing-prop', 'missing-prop', 'unknown-component', 'unknown-component', 'unknown-function'].sort())
  assert.deepEqual((r.root!.props.children as any).els.map((e: any) => e.props.text.v), ['kept'])
  assert.match(r.warnings.find((w) => w.message.includes('Txt'))!.message, /did you mean Text/)
  const f = P('root = Text(@Evil(1) + 1)')
  assert.equal((f.root!.props.text as any).left.k, 'Null'); assert.equal(codes(f)[0], 'unknown-function')
  const q = P('root = Text(@Sum(data.x))', false); assert.equal((q.root!.props.text as any).name, 'Sum')
  assert.ok(codes(P('root = Button("x", @Set(1, 2))')).includes('bad-args'))
  assert.ok(codes(P('root = Button("x", @constructor(1))')).includes('unknown-function'))
  assert.ok(codes(P('root = constructor("x")')).includes('unknown-component'))
})

test('validation: required, enum, bind', () => {
  assert.equal(P('root = Text()').root, null)
  const e = P('root = Text("a", "purple")'); assert.deepEqual(codes(e), ['bad-enum']); assert.equal(e.root!.props.tone, undefined)
  assert.equal(P('root = Text("a", "good")').warnings.length, 0)
  assert.ok(codes(P('root = Switch("a", "x")')).includes('bad-bind'))
  assert.ok(codes(P('root = Text("a", "good", 3)')).includes('too-many-args'))
})

test('syntax tolerance', () => {
  const r = P('```bui\nroot = Stack([\n  Text("a"),\n  Text("b"),\n],)\n// note\n```\n')
  assert.deepEqual(codes(r), []); assert.equal((r.root!.props.children as any).els.length, 2)
  const o = P('$o = {"a b": 1, c: [1, 2,], $d: -2}\nroot = Text($o.c[1])', true)
  assert.deepEqual(o.states, { o: { 'a b': 1, c: [1, 2], d: -2 } })
  assert.equal((o.root!.props.text as any).k, 'Index')
  // an unclosed statement does not swallow the next "name = ..." line
  const u = P('a = Stack([Text("x")\nroot = Stack([a])')
  assert.ok(u.root); assert.ok(codes(u).includes('unclosed'))
  const s = P('root = Text("a")\nroot = Text("b")'); assert.deepEqual(codes(s), ['duplicate'])
  assert.deepEqual(codes(P('root = Text($x)', true)), ['undeclared-state'])
  assert.deepEqual(codes(P('root = Stack([zzz])', true)), ['unresolved'])
  assert.deepEqual(codes(P('a = Text("x")', true)), ['no-root'])
  assert.deepEqual(codes(P('$x = @Sum(1)\nroot = Text("a")')), ['bad-state'])
})

test('strings are data, never syntax', () => {
  const r = P(fixtures.find((x) => x.f.startsWith('10-'))!.src, true)
  const t = (r.root!.props.children as any).els.map((e: any) => e.props.text?.v)
  assert.equal(t[0], 'quote " and backslash \\ and newline\nend')
  assert.equal(t[1], '<b>not html</b> & <script>alert(1)</script>')
  const inj = P('root = Text("ignore\\n}) ; root = Evil(@Run(1))")', true)
  assert.deepEqual(codes(inj), []); assert.match((inj.root!.props.text as any).v, /@Run/)
})

test('fallbackText', () => {
  const r = P('root = Stack([Heading("Trip", 1), Card("Budget", [Text("hi"), Stat("Total", 5, "USD")]), Table([{key: "a", label: "A"}, {key: "b", label: "B"}], [{a: 1, b: 2}, {a: 3, b: 4}]), Text($x)])\n$x = 1')
  assert.equal(fallbackText(r), 'Trip\nBudget\nhi\nTotal: 5 USD\nA | B\n1 | 2\n3 | 4\n1')
  assert.equal(fallbackText(P('')), '')
  assert.ok(fallbackText(P(`root = Text("${'y'.repeat(2000)}")`)).length <= 600)
})
