// Dev-only: our parser vs the OpenUI Lang 1.0.1 reference (@openuidev/lang-core, a devDependency, never shipped).
// Both trees are normalised (static literals collapsed, `$` stripped, oracle placeholder `data` -> Data, bookkeeping
// fields dropped) and compared. Deliberate divergences (see the spike doc):
//  - fixture 12 (stream cut mid-string) is compared too; both autoclose.
//  - BUI has no Query/Mutation/@Run and a fixed library-function set; those are the same names declared below.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createParser } from '@openuidev/lang-core'
import { parseBui } from './index.js'
import { TEST_FNS, TEST_REGISTRY } from './testregistry.js'

const dir = new URL('./fixtures/', import.meta.url)
const fixtures = readdirSync(dir).filter((f) => f.endsWith('.bui')).sort()

const BUILTIN = ['Count', 'First', 'Last', 'Sum', 'Avg', 'Min', 'Max', 'Round', 'Abs', 'Floor', 'Ceil', 'Sort', 'Filter', 'Each']
// createParser(schema) keeps lang-core's builtin @fns and adds our library fns (a plain ParamMap.callDefs would replace the builtins).
const oracle = createParser({
  $defs: Object.fromEntries(Object.entries(TEST_REGISTRY).map(([n, s]) => [n, {
    properties: Object.fromEntries(s.params.map((p) => [p.name, {}])),
    required: s.params.filter((p) => p.required).map((p) => p.name),
  }])),
  functions: Object.fromEntries(TEST_FNS.filter((f) => !BUILTIN.includes(f)).map((f) => [f, { params: { properties: { a0: {}, a1: {}, a2: {}, a3: {} } } }])),
} as any)

const mv = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, norm(v)]))
function norm(x: any): any {
  if (x === null || typeof x !== 'object') return x
  if (Array.isArray(x)) return x.map(norm)
  if (x.type === 'el' || x.type === 'element') return { el: x.name ?? x.typeName, props: mv(x.props) }
  switch (x.k) {
    case 'Str': case 'Num': case 'Bool': return x.v
    case 'Null': return null
    case 'Arr': return x.els.map(norm)
    case 'Obj': return Object.fromEntries(x.entries.map(([k, v]: [string, any]) => [k, norm(v)]))
    case 'StateRef': return { k: 'StateRef', n: x.n.replace(/^\$/, '') }
    case 'Ph': case 'Data': return { k: 'Data' }
    case 'Comp': return { k: 'Comp', name: x.name, args: x.args.map(norm) }
    case undefined: return mv(x)
    default: return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, norm(v)]))
  }
}

for (const f of fixtures)
  test(`conformance: ${f}`, () => {
    const src = readFileSync(new URL(f, dir), 'utf8')
    const ours = parseBui(src, { registry: TEST_REGISTRY, fns: TEST_FNS })
    const theirs = oracle.parse(src)
    assert.deepEqual(norm(ours.root), norm(theirs.root), f)
    assert.deepEqual(ours.unresolved, theirs.meta.unresolved.filter((n: string) => n !== 'data'), f)
  })
