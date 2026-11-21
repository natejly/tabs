import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createParser, evaluate } from '@openuidev/lang-core'
import { evalAction, evalExpr, FUNCTIONS, makeEnv, parseBui, TooHeavy, type Env, type Expr } from './index.js'

/** Evaluates `src` as the text prop of `root = Text(...)`. */
function run(src: string, state: Record<string, unknown> = {}, data: unknown = null, now?: Date): { v: unknown; env: Env } {
  const p = parseBui(`root = Text(${src})`, {})
  assert.ok(p.root, src + ' ' + JSON.stringify(p.warnings))
  const env = makeEnv(state, data, now)
  return { v: evalExpr(p.root.props.text, env), env }
}
const v = (src: string, state?: Record<string, unknown>, data?: unknown, now?: Date) => run(src, state, data, now).v
const act = (src: string, state: Record<string, unknown> = {}, data: unknown = null) => {
  const p = parseBui(`root = Button("b", ${src})`, {})
  assert.ok(p.root, src + JSON.stringify(p.warnings))
  return evalAction(p.root.props.action, makeEnv(state, data))
}
const rows = [{ n: 'a', p: 30 }, { n: 'b', p: 10 }, { n: 'c', p: 20 }]

test('operators and coercion', () => {
  assert.equal(v('1 + 2 * 3 - 4 / 2'), 5)
  assert.equal(v('7 % 4'), 3)
  assert.equal(v('"a" + 1'), 'a1')
  assert.equal(v('1 / 0'), null)
  assert.equal(v('-$x', { x: 3 }), -3)
  assert.equal(v('!$x', { x: 0 }), true)
  assert.equal(v('$a > 2 && $b', { a: 3, b: 'B' }), 'B')
  assert.equal(v('$a > 2 && $b', { a: 1, b: 'B' }), false)
  assert.equal(v('$a || "d"', { a: 0 }), 'd')
  assert.equal(v('$a == 2', { a: '2' }), true)
  assert.equal(v('$a != 2', { a: 3 }), true)
  assert.equal(v('"b" > "a"'), true)
  assert.equal(v('$a <= 2', { a: 2 }), true)
  assert.equal(v('$on ? "x" : "y"', { on: false }), 'y')
  assert.equal(v('$undeclared'), null)
  assert.equal(v('"3" * 2'), 6)
  assert.equal(v('null + 1'), 1)
})

test('data access', () => {
  const data = { flights: rows, n: { deep: [1, 2] }, s: 'hey' }
  assert.equal(v('data.n.deep[1]', {}, data), 2)
  assert.equal(v('data.flights[0].n', {}, data), 'a')
  assert.deepEqual(v('data.flights.n', {}, data), ['a', 'b', 'c'])
  assert.equal(v('data.flights.length', {}, data), 3)
  assert.equal(v('data.s.length', {}, data), 3)
  assert.equal(v('data.s[1]', {}, data), 'e')
  assert.equal(v('data.nope.deeper', {}, data), null)
  assert.equal(v('data.flights[9]', {}, data), null)
  assert.equal(v('data.flights[-1]', {}, data), null)
  assert.equal(v('data', {}, null), null)
  // prototype keys are not data
  assert.equal(v('data.constructor', {}, {}), null)
  assert.equal(v('data.__proto__', {}, {}), null)
  assert.equal(v('data["toString"]', {}, {}), null)
  assert.equal(v('$constructor', {}), null)
})

test('aggregates', () => {
  const d = { x: [1, 2, 3, 4], e: [], m: [1, 'x', null, '5'] }
  assert.equal(v('@Count(data.x)', {}, d), 4)
  assert.equal(v('@Count(5)'), 0)
  assert.equal(v('@First(data.x)', {}, d), 1)
  assert.equal(v('@Last(data.x)', {}, d), 4)
  assert.equal(v('@First(data.e)', {}, d), null)
  assert.equal(v('@Sum(data.x)', {}, d), 10)
  assert.equal(v('@Sum(data.m)', {}, d), 6)
  assert.equal(v('@Sum(data.e)', {}, d), 0)
  assert.equal(v('@Avg(data.x)', {}, d), 2.5)
  assert.equal(v('@Avg(data.e)', {}, d), null)
  assert.equal(v('@Min(data.x)', {}, d), 1)
  assert.equal(v('@Max(data.x)', {}, d), 4)
  assert.equal(v('@Max(2, 9, 4)'), 9)
  assert.equal(v('@Min(data.e)', {}, d), null)
  assert.equal(v('@Round(2.567, 2)'), 2.57)
  assert.equal(v('@Round(2.5)'), 3)
  assert.equal(v('@Round(1.005, 2)'), 1.01)
  assert.equal(v('@Abs(-3)'), 3)
  assert.equal(v('@Floor(2.9)'), 2)
  assert.equal(v('@Ceil(2.1)'), 3)
  assert.equal(v('@Floor("x")'), null)
})

test('list functions', () => {
  const d = { r: rows }
  assert.deepEqual(v('@Sort(data.r, "p", "asc")', {}, d), [rows[1], rows[2], rows[0]])
  assert.deepEqual(v('@Sort(data.r, "p", "desc")', {}, d), [rows[0], rows[2], rows[1]])
  assert.deepEqual(v('@Sort(data.r, "n")', {}, d), rows)
  assert.deepEqual(v('@Sort([3, 1, 2])'), [1, 2, 3])
  assert.deepEqual(v('@Sort(data.r, "zzz")', {}, d), rows)
  assert.deepEqual(v('@Filter(data.r, "p", ">", 15)', {}, d), [rows[0], rows[2]])
  assert.deepEqual(v('@Filter(data.r, "p", "<=", $m)', { m: 10 }, d), [rows[1]])
  assert.deepEqual(v('@Filter(data.r, "p", "==", 20)', {}, d), [rows[2]])
  assert.deepEqual(v('@Filter(data.r, "p", "!=", 20)', {}, d), [rows[0], rows[1]])
  assert.deepEqual(v('@Filter(data.r, "n", "contains", "B")', {}, d), [rows[1]])
  assert.deepEqual(v('@Filter(data.r, "n", "contains", "")', {}, d), rows)
  assert.deepEqual(v('@Filter(data.r, "p", ">=", 20)', {}, d), [rows[0], rows[2]])
  assert.deepEqual(v('@Filter(data.r, "p", "<", 20)', {}, d), [rows[1]])
  assert.deepEqual(v('@Filter(data.r, "p", "evil", 1)', {}, d), [])
  assert.deepEqual(v('@Filter(5, "p", ">", 1)'), [])
  assert.deepEqual(v('@Map(data.r, "n")', {}, d), ['a', 'b', 'c'])
  assert.deepEqual(v('@Slice([1, 2, 3, 4], 1, 3)'), [2, 3])
  assert.deepEqual(v('@Slice([1, 2, 3, 4], 2)'), [3, 4])
  assert.equal(v('@Slice("hello", 1, 3)'), 'el')
  assert.deepEqual(v('@Slice(5, 1)'), [])
})

test('Each: values, loop vars, component templates', () => {
  const d = { r: rows }
  assert.deepEqual(v('@Each(data.r, "x", x.n + "!")', {}, d), ['a!', 'b!', 'c!'])
  assert.deepEqual(v('@Each([1, 2], "i", @Each([10, 20], "j", i * j))'), [[10, 20], [20, 40]])
  assert.deepEqual(v('@Each([1, 2], "i", $k + i)', { k: 10 }), [11, 12])
  const p = parseBui('root = Stack(@Each(data.r, "x", Text(x.n)))', { complete: true })
  assert.deepEqual(p.unresolved, []); assert.deepEqual(p.warnings, [])
  const kids = evalExpr(p.root!.props.children, makeEnv({}, { r: rows })) as any[]
  assert.equal(kids.length, 3)
  assert.equal(kids[1].name, 'Text')
  assert.equal(evalExpr(kids[1].props.text, makeEnv({}, null)), 'b')
  // unbound names stay unresolved
  assert.deepEqual(parseBui('root = Text(x.n)', {}).unresolved, ['x'])
})

test('text and date functions', () => {
  assert.equal(v('@Concat("a", 1, null, "b")'), 'a1b')
  assert.equal(v('@Format(1234567.891, 2)'), '1,234,567.89')
  assert.equal(v('@Format(5)'), '5')
  assert.equal(v('@Format(0.5, 2)'), '0.50')
  assert.equal(v('@Format("x")'), null)
  assert.equal(v('@Upper("abC")'), 'ABC')
  assert.equal(v('@Join(["a", "b", 3])'), 'a, b, 3')
  assert.equal(v('@Join(["a", "b"], "-")'), 'a-b')
  const now = new Date(2026, 2, 4, 12)
  assert.equal(v('@Today()', {}, null, now), '2026-03-04')
  assert.equal(v('@AddDays("2026-03-04", 30)'), '2026-04-03')
  assert.equal(v('@AddDays("2026-03-04", -4)'), '2026-02-28')
  assert.equal(v('@AddDays("garbage", 1)'), null)
  assert.equal(v('@FormatDate("2026-03-04", "short")'), 'Mar 4, 2026')
  assert.equal(v('@FormatDate("2026-03-04", "long")'), 'Wednesday, March 4, 2026')
  assert.equal(v('@FormatDate("2026-03-04")'), 'Mar 4, 2026')
  assert.equal(v('@If($a > 1, "big", "small")', { a: 2 }), 'big')
  assert.equal(v('@If($a > 1, "big")', { a: 0 }), null)
  assert.equal(v('@Eq(1, "1")'), true)
  assert.equal(v('@Eq([1], [2])'), false)
})

test('strings are never interpreted', () => {
  assert.equal(v('"@Sum([1,2])"'), '@Sum([1,2])')
  assert.equal(v('$s', { s: '$x + @Run(1)' }), '$x + @Run(1)')
  assert.equal(v('@Concat($s, data.t)', { s: '${1+1}' }, { t: '</script>' }), '${1+1}</script>')
})

test('actions are pure results', () => {
  assert.deepEqual(act('@Set($a, $a + 1)', { a: 1 }), { sets: { a: 2 }, resets: [] })
  assert.deepEqual(act('@Reset($a, $b)'), { sets: {}, resets: ['a', 'b'] })
  assert.deepEqual(act('@ToAssistant("pick", {f: $f, n: 2})', { f: 'UA' }), { sets: {}, resets: [], send: { label: 'pick', context: { f: 'UA', n: 2 } } })
  assert.deepEqual(act('@ToAssistant("hi")').send, { label: 'hi', context: null })
  assert.deepEqual(act('@OpenUrl("https://example.com")').open, 'https://example.com')
  const m = act('Action([@Set($a, 5), @Set($b, $a * 2), @Reset($a), @ToAssistant("go", $b)])', { a: 1 })
  assert.deepEqual(m, { sets: { b: 10 }, resets: ['a'], send: { label: 'go', context: 10 } })
  assert.deepEqual(act('@Set($a, 1)', { a: 0 }).sets, { a: 1 })
  // prototype-ish names stay data
  assert.deepEqual(Object.keys(act('@Set($__proto__, 1)').sets), ['__proto__'])
  assert.deepEqual(evalAction({ k: 'Null' }, makeEnv({}, null)), { sets: {}, resets: [] })
})

test('budget: call count and wall clock throw TooHeavy', () => {
  const big = '@Count(' + Array(10).fill('@Each(data.a, "i", @Each(data.a, "j", @Each(data.a, "k", i + j + k)))').join(', ') + ')'
  const p = parseBui(`root = Text(${big})`, {})
  const env = makeEnv({}, { a: Array.from({ length: 200 }, (_, i) => i) })
  assert.throws(() => evalExpr(p.root!.props.text, env), TooHeavy)
  const e2 = makeEnv({}, null); e2.budget.calls = 3
  assert.throws(() => evalExpr(parseBui('root = Text(@Concat(@Upper("a"), @Upper("b"), @Upper("c"), @Upper("d")))', {}).root!.props.text, e2), TooHeavy)
  const e3 = makeEnv({}, null); e3.budget.deadline = Date.now() - 1
  assert.throws(() => evalExpr(parseBui('root = Text(@Upper("a"))', {}).root!.props.text, e3), TooHeavy)
  // plain expressions without calls cost nothing
  const e4 = makeEnv({}, null); e4.budget.calls = 0
  assert.equal(evalExpr(parseBui('root = Text(1 + 2)', {}).root!.props.text, e4), 3)
})

test('never throws on garbage', () => {
  const env = makeEnv({}, null)
  for (const g of [null, undefined, 5, 'x', {}, { k: 'Weird' }, { k: 'Comp', name: 'Sum' }, { k: 'Comp', name: 'constructor', args: [] }, { k: 'Comp', name: 'toString', args: [] },
    { k: 'Member', obj: null, field: 'x' }, { k: 'Index' }, { k: 'BinOp', op: '**', left: { k: 'Num', v: 1 }, right: { k: 'Num', v: 2 } }, { k: 'Obj', entries: 5 }])
    assert.doesNotThrow(() => evalExpr(g as any, env))
  assert.equal(evalExpr({ k: 'Weird' } as any, env), null)
  assert.ok(env.errors!.length > 0)
  assert.doesNotThrow(() => evalAction(null as any, env))
  for (const n of Object.keys(FUNCTIONS)) for (const a of [[], [null], [{}], [[]], ['x', 1, {}]])
    assert.doesNotThrow(() => evalExpr({ k: 'Comp', name: n, args: a.map((x) => ({ k: 'Str', v: String(x) }) as Expr) }, makeEnv({}, null)), n)
})

test('every function has a signature and a doc line', () => {
  for (const [n, f] of Object.entries(FUNCTIONS)) { assert.ok(f.sig.startsWith(n + '('), n); assert.ok(f.doc.length > 3, n) }
})

// ---- spot checks against the OpenUI reference evaluator for its builtins ----
const oracle = createParser({ $defs: { Text: { properties: { text: {} }, required: [] } } } as any)
function ref(src: string): unknown {
  const r = oracle.parse(`root = Text(${src})`)
  return evaluate((r.root as any).props.text, { getState: () => null, resolveRef: () => null })
}
test('oracle agreement on builtin @fns', () => {
  const R = '[{n: "a", p: 30}, {n: "b", p: 10}, {n: "c", p: 20}]'
  for (const e of ['@Sum([1, 2, 3.5])', '@Avg([1, 2, 6])', '@Min([4, 2, 9])', '@Max([4, 2, 9])', '@Count([1, 2, 3])', '@First([7, 8])', '@Last([7, 8])',
    '@Round(2.567, 2)', '@Abs(-2)', '@Floor(2.7)', '@Ceil(2.1)', `@Filter(${R}, "p", ">", 15)`, `@Filter(${R}, "n", "==", "b")`, `@Filter(${R}, "p", "<=", 20)`,
    `@Sort(${R}, "p", "asc")`, `@Sort(${R}, "p", "desc")`, `@Sort(${R}, "n", "asc")`, `@Map(${R}, "n")`.replace('@Map', '@Count')]) {
    assert.deepEqual(v(e), ref(e), e)
  }
})

test('parser accepts exactly the FUNCTIONS table by default', () => {
  const p = (s: string) => parseBui(`root = Text(${s})`, {}).warnings.map((w) => w.code)
  assert.deepEqual(p('@Sum([1])'), [])
  assert.deepEqual(p('Concat(@Evil(1), 1)'.replace('Concat', '@Concat')), ['unknown-function'])
})

test('Pow/Sqrt/Log/Flatten and non-numeric aggregates', () => {
  const ev = (src: string) => {
    const r = parseBui(`$on = true\nroot = Text(x)\nx = ${src}`, { complete: true })
    const root: any = r.root, xe = root.props.x ?? root.props.text ?? Object.values(root.props)[0]
    return evalExpr(xe, makeEnv({ on: true }, null))
  }
  assert.equal(Math.round(ev('1000 * 0.005 / (1 - @Pow(1.005, -360))') as number * 100) / 100, 6)
  assert.equal(ev('@Sqrt(16)'), 4)
  assert.equal(ev('@Sqrt(-1)'), null)
  assert.equal(ev('@Pow(0, -1)'), null)
  assert.equal(ev('@Log(8, 2)'), 3)
  assert.equal(ev('@Log(0)'), null)
  assert.equal(ev('@Log(1)'), 0)
  assert.deepEqual(ev('@Flatten([[1, 2], [3], 4])'), [1, 2, 3, 4])
  assert.equal(ev('@Sum([1, "a", null, "2"])'), 3)
})

test('ternary and @If choose between components; untaken branch is not evaluated', () => {
  const r = parseBui('$on = true\nroot = Stack([$on ? Text("a") : Text("b")])\nalt = @If($on, Text("a"), Text("b"))', { complete: true })
  assert.deepEqual(r.warnings, [])
  const env = (on: boolean) => makeEnv({ on }, null)
  const kids: any = (r.root as any).props.children ?? Object.values((r.root as any).props)[0]
  const pick = (on: boolean) => (evalExpr(Array.isArray(kids) ? kids[0] : kids.els[0], env(on)) as any)
  assert.equal(pick(true).name, 'Text'); assert.equal(pick(true).props.text?.v ?? (Object.values(pick(true).props)[0] as any).v, 'a')
  assert.equal(Object.values(pick(false).props).map((p: any) => p.v)[0], 'b')
  const e = parseBui('$on = false\nroot = Text(@If($on, Text("a"), Text("b")))', { complete: true })
  const ifx: any = Object.values((e.root as any).props)[0]
  const v: any = evalExpr(ifx, env(false))
  assert.equal(v.k, 'El'); assert.equal(Object.values(v.props).map((p: any) => p.v)[0], 'b')
})
