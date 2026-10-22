import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as kit from '../canvas-kit/kit'
import { compileCanvas } from '../../../server/src/plugins/canvas/compile'

// What the runtime does with a compiled module (minus the DOM): same require map, same wrapper.
const run = (tsx: string) => {
  const module = { exports: {} as { default?: React.ComponentType } }
  const mods: Record<string, unknown> = { react: React, 'boathouse/canvas': kit }
  new Function('require', 'module', 'exports', 'React', compileCanvas(tsx).js)((n: string) => { if (!(n in mods)) throw new Error(`Cannot import "${n}"`); return mods[n] }, module, module.exports, React)
  return renderToStaticMarkup(React.createElement(module.exports.default!))
}

test('a compiled tsx canvas renders against the kit', () => {
  const html = run(`import { useState } from 'react'
import { Section, Checklist, Table, BarChart, LineChart, Math, useCanvasState } from 'boathouse/canvas'
export default function Canvas() {
  const [n] = useState<number>(2)
  const [s] = useCanvasState('k', 'init')
  return <div><Section id="a" title="Plan"><Checklist id="c" items={['one', 'two']} /></Section>
    <Table columns={['x', 'y']} rows={[['a', n], ['b', 3]]} />
    <BarChart data={[{ label: 'a', value: 2 }, { label: 'b', value: 5 }]} /><LineChart data={[{ label: 'a', value: 1 }, { label: 'b', value: 4 }]} />
    <Math tex="x^2" block /><p>{s}</p></div>
}`)
  for (const re of [/Plan/, /one/, /<table/, /<rect/, /<polyline/, /katex/, /<p>init<\/p>/]) assert.match(html, re)
})

test('state loaded by the host wins over initial values', () => {
  kit.loadState({ 'check:a': true })
  assert.match(renderToStaticMarkup(React.createElement(kit.Checkbox, { id: 'a', label: 'x' })), /checked=""/)
  kit.loadState({})
})
