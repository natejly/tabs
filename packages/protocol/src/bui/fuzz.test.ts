import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { evalAction, evalExpr, FUNCTIONS, makeEnv, parseBui, TooHeavy, fallbackText, MAX_SPEC, type ElNode, type Expr } from './index.js'

// Fuzz + adversarial inputs: parse and evaluate must never throw (but TooHeavy), never hang, and stay inside the budgets.
let seed = 0x9e3779b9
const rnd = () => ((seed = (Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x6d2b79f5) | 0) >>> 0) / 4294967296
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!

/** Parse, then evaluate every prop of every element (as the renderer does) and run all actions. Returns elapsed ms. */
function drive(src: string, data: unknown = null): number {
  const t0 = Date.now()
  const p = parseBui(src, { complete: true })
  assert.ok(p.stats.nodes <= 1500 && p.stats.depth <= 16 + 1, `budget: ${JSON.stringify(p.stats)}`)
  const env = makeEnv(p.states, data)
  let seen = 0
  const walk = (e: Expr) => {
    if (++seen > 20_000) return
    let v: unknown
    try { v = e.k === 'El' ? null : evalExpr(e, env) } catch (x) { if (!(x instanceof TooHeavy)) throw x; return }
    if (e.k === 'El') for (const x of Object.values((e as ElNode).props)) { walk(x); if (x.k === 'Comp') try { evalAction(x, env) } catch (y) { if (!(y instanceof TooHeavy)) throw y } }
    else if (e.k === 'Arr') e.els.forEach(walk)
    void v
  }
  if (p.root) walk(p.root)
  fallbackText(p, data)
  return Date.now() - t0
}

const TOKS = ['root', '=', 'Stack', 'Text', 'Button', 'Table', 'Card', '(', ')', '[', ']', '{', '}', ',', ':', '.', '?', '!', '-', '+', '*', '/', '%', '&&', '||', '==', '<=',
  '"x"', "'y", '"unterminated', '\\', '$a', '$b', '@Each', '@Sum', '@Set', '@ToAssistant', '@OpenUrl', '@If', '@Format', '@Filter', 'a', 'b', 'data', 'data.rows', 'null', 'true', '1', '1e999', '0.5', '\n', '\n', ' ', '__proto__', 'constructor', '```', '//', '\u0000', '‮', '😀']
const fixtures = readdirSync(new URL('./fixtures', import.meta.url)).map((f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'))

test('fuzz: random token soup never throws or hangs', () => {
  for (let i = 0; i < 1500; i++) {
    const n = 1 + Math.floor(rnd() * 120)
    let s = ''
    for (let j = 0; j < n; j++) s += pick(TOKS) + (rnd() < 0.5 ? ' ' : '')
    assert.ok(drive(s, { rows: [{ a: 1 }] }) < 1000, JSON.stringify(s))
  }
})

test('fuzz: mutated fixtures never throw or hang', () => {
  for (let i = 0; i < 1500; i++) {
    const chars = [...pick(fixtures)]
    for (let m = 0, k = 1 + Math.floor(rnd() * 6); m < k; m++) {
      const at = Math.floor(rnd() * (chars.length + 1)), r = rnd()
      if (r < 0.4) chars.splice(at, 1)
      else if (r < 0.8) chars.splice(at, 0, pick(TOKS))
      else chars.splice(at, 0, ...chars.slice(0, at).slice(-20))
    }
    const s = chars.join('')
    assert.ok(drive(s, { rows: [{ a: 1 }] }) < 1000, JSON.stringify(s))
  }
})

test('fuzz: every prefix of every fixture parses (streaming)', () => {
  for (const f of fixtures) for (let i = 0; i <= f.length; i++) parseBui(f.slice(0, i), {})
})

test('adversarial: shapes aimed at exponential or deep work', () => {
  const cases: Record<string, string> = {
    // a DAG of arrays shared through refs: 2^60 leaves if nothing counts the containers
    arrDag: Array.from({ length: 60 }, (_, i) => `s${i} = [s${i + 1}, s${i + 1}]`).join('\n') + '\ns60 = []\nroot = Text(s0)',
    objDag: Array.from({ length: 60 }, (_, i) => `s${i} = {a: s${i + 1}, b: s${i + 1}}`).join('\n') + '\ns60 = {}\nroot = Text(s0)',
    elDag: Array.from({ length: 60 }, (_, i) => `s${i} = Stack([s${i + 1}, s${i + 1}])`).join('\n') + '\ns60 = Text("x")\nroot = s0',
    failDag: Array.from({ length: 60 }, (_, i) => `s${i} = Text(s${i + 1}, s${i + 1})`).join('\n') + '\ns60 = Text()\nroot = s0',
    exprDag: Array.from({ length: 60 }, (_, i) => `s${i} = s${i + 1} + s${i + 1}`).join('\n') + '\ns60 = "x"\nroot = Text(s0)',
    deepParens: `root = Text(${'('.repeat(30000)}1${')'.repeat(30000)})`,
    deepArrays: `root = Text(${'['.repeat(30000)}`,
    deepUnary: `root = Text(${'!'.repeat(30000)}1)`,
    longChain: `root = Text(a${'.a'.repeat(30000)})`,
    longIndex: `root = Text(a${'[0]'.repeat(20000)})`,
    longSum: `root = Text(${'1+'.repeat(30000)}1)`,
    longTernary: `root = Text(${'1?2:'.repeat(20000)}3)`,
    manyStmts: Array.from({ length: 5000 }, (_, i) => `a${i} = ${i}`).join('\n') + '\nroot = Text("x")',
    longName: `${'x'.repeat(60000)} = Foo()\nroot = ${'Y'.repeat(3000)}()`,
    manyUnknown: 'root = Stack([' + Array.from({ length: 1500 }, (_, i) => `Nope${'z'.repeat(30)}${i}()`).join(',') + '])',
    eachNest: 'root = Stack(@Each(data.rows, "a", @Each(data.rows, "b", @Each(data.rows, "c", Text(a.n + b.n + c.n)))))',
    eachFn: 'root = Text(@Join(@Each(data.rows, "a", @Join(data.rows, "-")), "+"))',
    sortBig: 'root = Text(@Count(@Sort(@Sort(data.rows, "n", "desc"), "n")))',
    unterminated: 'root = Text("' + 'a'.repeat(100000),
    huge: 'root = Text("x")\n'.repeat(MAX_SPEC),
  }
  const data = { rows: Array.from({ length: 5000 }, (_, i) => ({ n: String(i), v: i })) }
  for (const [name, s] of Object.entries(cases)) {
    const ms = drive(s, data)
    assert.ok(ms < 1500, `${name} took ${ms}ms`)
  }
})

test('functions: no prototype access and no big allocations', () => {
  const run = (src: string, state: Record<string, unknown> = {}, data: unknown = null) => {
    const p = parseBui(`root = Text(${src})`, { complete: true })
    assert.ok(p.root, src)
    return evalExpr(p.root.props.text!, makeEnv(state, data))
  }
  const evil = Object.create(null) as Record<string, unknown>
  for (const k of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', 'prototype']) {
    assert.equal(run(`data.${k}`, {}, {}), null, k)
    assert.equal(run(`data["${k}"]`, {}, {}), null, k)
    assert.equal(run(`@Map(data.rows, "${k}")`, {}, { rows: [{}] })?.toString(), '', k)
    assert.deepEqual(run(`@Filter(data.rows, "n", "${k}", 1)`, {}, { rows: [{ n: 1 }] }), [], `op ${k}`)
    assert.equal(run(`$${k}`, evil), null, k)
  }
  assert.equal(run('@Sort(data.rows, "constructor")', {}, { rows: [{}] })?.toString(), '[object Object]')
  // Format / Round / Pow / Slice / Join / Concat stay bounded
  assert.ok(String(run('@Format(1, 1e9)')).length < 100)
  assert.ok(String(run('@Format(1e300, 20)')).length < 500)
  assert.ok(String(run('@Round(1, 1e9)')).length < 100)
  const big = 'x'.repeat(4000)
  const t0 = Date.now()
  let v = run(`@Concat(@Concat("${big}","${big}"),@Concat("${big}","${big}"))`)
  assert.ok(String(v).length <= 16000)
  try { v = run('@Join(@Each(data.rows, "r", @Join(data.rows, "abcdef")), "+")', {}, { rows: Array.from({ length: 20000 }, () => 'a') }) } catch (e) { assert.ok(e instanceof TooHeavy) }
  assert.ok(Date.now() - t0 < 2000)
  for (const name of Object.keys(FUNCTIONS)) assert.ok(!/regex|repeat|pad|match/i.test(name), `${name}: no regex/repeat style functions`)
})
