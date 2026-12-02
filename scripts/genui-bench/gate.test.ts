// Parse gate for the golden specs: every case must parse clean, stay in the limits, evaluate without errors and have a usable text fallback.
// Run: pnpm genui:bench (from the repo root).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  COMPONENTS, FALLBACK_CHARS, FUNCTIONS, MAX_NODES, MAX_STATEMENTS, evalAction, evalExpr, fallbackText, isEl, makeEnv, parseBui,
  type ElNode, type Env,
} from '../../packages/protocol/src/index.js'
import { GOLDEN } from './golden.js'

const SHOWCASE = ['flight-comparison', 'budget-calculator', 'habit-tracker', 'bot-files-dashboard', 'feedback-form']
const ACTIONS = ['ToAssistant', 'OpenUrl', 'Set', 'Reset']

/** Evaluates every prop of every reachable element the way a renderer would; returns the elements and the eval errors. */
function walk(root: ElNode, env: Env): { els: ElNode[]; actions: ReturnType<typeof evalAction>[] } {
  const els: ElNode[] = [], actions: ReturnType<typeof evalAction>[] = []
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(visit)
    if (!v || typeof v !== 'object' || (v as ElNode).k !== 'El') return
    const n = v as ElNode
    els.push(n)
    for (const [k, e] of Object.entries(n.props)) {
      if (COMPONENTS[n.name].params.find((p) => p.name === k)?.type === 'action') actions.push(evalAction(e, env))
      else visit(evalExpr(e, env))
    }
  }
  visit(root)
  return { els, actions }
}

test('24 distinct cases, the 5 showcase ids, distinct non-nested prompts', () => {
  assert.equal(GOLDEN.length, 24)
  assert.equal(new Set(GOLDEN.map((c) => c.id)).size, 24)
  for (const id of SHOWCASE) assert.ok(GOLDEN.some((c) => c.id === id), id)
  for (const a of GOLDEN) for (const b of GOLDEN) if (a !== b) assert.ok(!b.prompt.toLowerCase().includes(a.prompt.toLowerCase()), `${a.id} prompt inside ${b.id}`)
})

const rows: string[] = []
for (const c of GOLDEN) {
  test(`golden ${c.id}`, () => {
    const p = parseBui(c.spec, { complete: true })
    assert.deepEqual(p.warnings, [])
    assert.ok(p.root, 'root')
    assert.ok(p.stats.statements <= MAX_STATEMENTS && p.stats.nodes <= MAX_NODES, JSON.stringify(p.stats))
    const fb = fallbackText(p, c.data)
    assert.ok(fb.length > 0 && fb.length <= FALLBACK_CHARS, `fallback ${fb.length}`)
    // names outside the registries (string literals stripped so text like "Hello (x)" is ignored)
    const code = c.spec.replace(/"(?:[^"\\]|\\.)*"/g, '""')
    for (const m of code.matchAll(/@(\w+)\(/g)) assert.ok(m[1] in FUNCTIONS || ACTIONS.includes(m[1]), `@${m[1]}`)
    for (const m of code.matchAll(/(?<![@$\w.])([A-Z]\w*)\(/g)) assert.ok(m[1] in COMPONENTS || m[1] === 'Action', m[1])
    const env = makeEnv(p.states, c.data)
    const { els, actions } = walk(p.root!, env)
    assert.ok(els.length > 1)
    assert.deepEqual(env.errors, [])
    assert.ok(actions.every((a) => a.sets !== undefined))
    for (const it of c.interactions ?? []) {
      const e2 = makeEnv({ ...p.states, ...it.set }, c.data)
      const w = walk(p.root!, e2)
      for (const [label, want] of Object.entries(it.stats ?? {})) {
        const stat = w.els.find((n) => n.name === 'Stat' && evalExpr(n.props.label, e2) === label)
        assert.ok(stat, `Stat ${label}`)
        assert.deepEqual(evalExpr(stat.props.value, e2), want, label)
      }
      if (it.click) {
        const b = w.els.find((n) => n.name === 'Button' && evalExpr(n.props.label, e2) === it.click!.button)
        assert.ok(b, `Button ${it.click.button}`)
        const r = evalAction(b.props.action, e2)
        assert.deepEqual(r.send, { label: it.click.label, context: it.click.context })
      }
      assert.deepEqual(e2.errors, [])
    }
    rows.push(`${c.id.padEnd(22)} ${String(c.spec.length).padStart(6)} chars ${String(Math.ceil(c.spec.length / 4)).padStart(5)} tokens  ${String(p.stats.nodes).padStart(5)} nodes`)
  })
}

test('token cost table', () => {
  const t = GOLDEN.map((c) => Math.ceil(c.spec.length / 4))
  console.log([...rows.sort(), `mean ${Math.round(t.reduce((a, b) => a + b, 0) / t.length)} tokens, max ${Math.max(...t)} tokens (chars/4)`].join('\n'))
  assert.ok(isEl)
})
