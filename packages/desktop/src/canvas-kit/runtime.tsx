// Canvas runtime, bundled to one IIFE (scripts/build-canvas-kit.mjs). The shell page carries the compiled module as JSON in #cv-js.
import { Component, createElement as h, type ReactNode } from 'react'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import * as kit from './kit'

declare const __KATEX_CSS__: string

class Boundary extends Component<{ children: ReactNode }, { err?: Error }> {
  state: { err?: Error } = {}
  static getDerivedStateFromError = (err: Error) => ({ err })
  render() { return this.state.err ? h('pre', { className: 'bh-err' }, String(this.state.err.stack || this.state.err.message)) : this.props.children }
}

const root = document.getElementById('root')!
const fail = (e: unknown) => { root.textContent = ''; const p = document.createElement('pre'); p.className = 'bh-err'; p.textContent = e instanceof Error ? e.stack || e.message : String(e); root.append(p) }

const style = document.createElement('style')
style.textContent = __KATEX_CSS__ + kit.CSS
document.head.append(style)

const mods: Record<string, unknown> = { react: React, 'boathouse/canvas': kit }
const mount = () => {
  try {
    const js = JSON.parse(document.getElementById('cv-js')!.textContent || '""') as string
    const module = { exports: {} as { default?: React.ComponentType } }
    new Function('require', 'module', 'exports', 'React', js)((n: string) => { if (!(n in mods)) throw new Error(`Cannot import "${n}"`); return mods[n] }, module, module.exports, React)
    const App = module.exports.default
    if (typeof App !== 'function') throw new Error('The canvas must `export default function Canvas()`')
    createRoot(root).render(h(Boundary, null, h(App)))
  } catch (e) { fail(e) }
}

// Persisted state lives in the host (the iframe is sandboxed with an opaque origin): ask for it, then render; changes are posted back.
kit.onSet((key, value) => parent.postMessage({ t: 'canvas-set', key, value }, '*'))
let started = false
const start = () => { if (!started) { started = true; mount() } }
addEventListener('message', (e) => {
  if (e.source !== parent) return
  const d = e.data as { t?: string; state?: unknown }
  if (d?.t === 'canvas-state' && d.state && typeof d.state === 'object') { kit.loadState(d.state as Record<string, unknown>); start() }
})
addEventListener('error', (e) => fail(e.error ?? e.message))
parent.postMessage({ t: 'canvas-ready' }, '*')
setTimeout(start, 600) // no host (opened standalone): render with defaults
