import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ToolInputEvent } from '@boathouse/protocol'
import { liveUi } from '../renderer/src/components/genui/logic'
import { liveReduce, registerLiveTool, type Live } from '../renderer/src/lib/liveTools'

registerLiveTool('ui_render', () => null)

const ev = (id: string, input: string, done?: true, name = 'ui_render'): ToolInputEvent => ({ type: 'tool_input', agentId: 'a', sessionId: 's', toolUseId: id, name, input, ...(done ? { done } : {}) })
const SAMPLE = JSON.stringify({ title: 'Trip "budget" é\n', spec: '$n = 3\nroot = Card("Hi \\"there\\"", [Text("a\\nb"), NumberInput("N", $n, 1, 9)])', data: { rows: [1, 2, { x: '"}' }] } })

test('every prefix of a ui_render input extracts without throwing, spec and title only grow', () => {
  let spec = '', title = ''
  for (let i = 0; i <= SAMPLE.length; i++) {
    const u = liveUi(SAMPLE.slice(0, i))
    assert.ok(u.spec.startsWith(spec), `spec shrank at ${i}`)
    assert.ok((u.title ?? '').startsWith(title), `title shrank at ${i}`)
    spec = u.spec; title = u.title ?? title
  }
  const full = JSON.parse(SAMPLE)
  assert.equal(spec, full.spec)
  assert.equal(title, full.title)
  assert.deepEqual(liveUi(SAMPLE).data, full.data)
})

test('data is null until the whole input is complete JSON', () => {
  const cut = SAMPLE.slice(0, SAMPLE.indexOf('"data"') + 20)
  assert.equal(liveUi(cut).data, null)
  assert.equal(liveUi('').spec, '')
  assert.equal(liveUi('not json').title, undefined)
})

test('reducer: only ui_render, cumulative input replaces, retry replaces, clear empties', () => {
  let s: Live[] = []
  assert.equal(liveReduce(s, { t: 'input', ev: ev('t1', '{}', undefined, 'canvas_create') }), s)
  s = liveReduce(s, { t: 'input', ev: ev('t1', '{"ti') })
  s = liveReduce(s, { t: 'input', ev: ev('t1', '{"title":"x"') })
  assert.equal(s.length, 1); assert.equal(s[0]!.input, '{"title":"x"')
  s = liveReduce(s, { t: 'input', ev: ev('t1', '{"ti') }) // late older chunk ignored
  assert.equal(s[0]!.input, '{"title":"x"')
  s = liveReduce(s, { t: 'input', ev: ev('t1', '{"title":"x"}', true) })
  assert.equal(s[0]!.done, true)
  s = liveReduce(s, { t: 'input', ev: ev('t2', '{"ti') })
  assert.deepEqual(s.map((x) => x.toolUseId), ['t2'])
  assert.deepEqual(liveReduce(s, { t: 'clear' }), [])
  const none: Live[] = []
  assert.equal(liveReduce(none, { t: 'clear' }), none)
})

test('streaming GenUi on a cut-off spec renders skeletons, never throws', async () => {
  const { GenUi } = await import('../renderer/src/components/genui/GenUi')
  const spec = JSON.parse(SAMPLE).spec as string
  for (let i = 0; i <= spec.length; i += 3) renderToStaticMarkup(createElement(GenUi, { spec: spec.slice(0, i), streaming: true }))
})
