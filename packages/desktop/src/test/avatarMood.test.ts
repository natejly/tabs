import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentStatus } from '@boathouse/protocol'
import { chatMood } from '../renderer/src/plugins/avatar/mood'
import { KEY, makePref } from '../renderer/src/plugins/avatar/prefs'

const dir = join(import.meta.dirname, '../renderer/src/plugins/avatar')

test('chatMood: busy beats failed, waiting is approval, failed idle is error', () => {
  const want: [AgentStatus, boolean, string][] = [['idle', false, 'idle'], ['idle', true, 'error'], ['thinking', false, 'working'], ['working', true, 'working'], ['thinking', true, 'working'], ['waiting', false, 'approval'], ['waiting', true, 'approval']]
  for (const [st, failed, m] of want) assert.equal(chatMood(st, failed), m, `${st} ${failed}`)
})

test('Ava is memoized so streaming tokens do not re-render it', () => {
  assert.match(readFileSync(join(dir, 'Ava.tsx'), 'utf8'), /export const Ava = memo\(function Ava/)
})

test('pref: default on, round trips, survives throwing storage', () => {
  const m = new Map<string, string>()
  const ok = makePref(() => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }))
  assert.equal(ok.get(), true)
  ok.set(false)
  assert.equal(m.get(KEY), '0')
  assert.equal(makePref(() => ({ getItem: (k) => m.get(k) ?? null, setItem: () => {} })).get(), false)
  const bad = makePref(() => { throw new Error('blocked') })
  assert.equal(bad.get(), true)
  bad.set(false)
  assert.equal(bad.get(), false, 'toggle still works for this session')
})

test('css has the reduced-motion rule', () => {
  const css = readFileSync(join(dir, 'avatar.css'), 'utf8')
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.ava, \.ava \* \{ animation: none !important; transition: none !important; \} \.ava\[data-orbit\] \{ pointer-events: none; cursor: auto; \} \}/)
  assert.doesNotMatch(css, /(^|[\s,])\.pb\b/m)
  assert.match(readFileSync(join(dir, '../../styles.css'), 'utf8'), /html\.blurred \*, html\.blurred \*::before/)
})

test('plugin sources are display only: no network, no api calls', () => {
  for (const f of readdirSync(dir).filter((f) => /\.(ts|tsx|css)$/.test(f))) {
    const src = readFileSync(join(dir, f), 'utf8').replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '')
    for (const bad of [/\bfetch\b/, /XMLHttpRequest/, /WebSocket/, /\bapi\./, /https?:\/\//]) assert.doesNotMatch(src, bad, `${f} ${bad}`)
  }
})

test('rail avatar css: only working animates the HTML layers; nothing inside the svg; error mark stays', () => {
  const css = readFileSync(join(dir, 'avatar.css'), 'utf8')
  assert.match(css, /\.ava-rail svg, \.ava-rail svg \* \{ animation: none !important; \}/)
  assert.match(css, /\.ava-rail \.mk:not\(\.err\)/)
})
