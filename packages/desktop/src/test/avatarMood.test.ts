import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentStatus } from '@boathouse/protocol'
import { chatMood, rowMood } from '../renderer/src/plugins/avatar/mood'
import { KEY, makePref } from '../renderer/src/plugins/avatar/prefs'

const dir = join(import.meta.dirname, '../renderer/src/plugins/avatar')

test('chatMood: busy beats failed, waiting is approval, failed idle is error', () => {
  const want: [AgentStatus, boolean, string][] = [['idle', false, 'idle'], ['idle', true, 'error'], ['thinking', false, 'working'], ['working', true, 'working'], ['thinking', true, 'working'], ['waiting', false, 'approval'], ['waiting', true, 'approval']]
  for (const [st, failed, m] of want) assert.equal(chatMood(st, failed), m, `${st} ${failed}`)
})

test('chatMood: a busy Bot that only waits on outside work is watching; an approval still wins', () => {
  assert.equal(chatMood('working', false, 'Watching Fix login'), 'watching')
  assert.equal(chatMood('thinking', true, 'Watching Fix login'), 'watching')
  assert.equal(chatMood('waiting', false, 'Watching Fix login'), 'approval')
  assert.equal(chatMood('idle', false, 'Watching Fix login'), 'idle')
})

test('rowMood: composing and waiting on the model think; a tool step works', () => {
  assert.equal(rowMood('working', true), 'thinking')
  assert.equal(rowMood('thinking', false), 'thinking')
  assert.equal(rowMood('working', false), 'working')
  assert.equal(rowMood('thinking', false, 'Reacting with a celebration emoji'), 'working')
  assert.equal(rowMood('idle', false, '  '), 'thinking')
})

test('Crewmate is memoized and animates through the shared ticker, not per-instance loops or React state', () => {
  const c = readFileSync(join(dir, '../../components/crewmate/Crewmate.tsx'), 'utf8')
  assert.match(c, /export const Crewmate = memo\(/)
  assert.doesNotMatch(c, /requestAnimationFrame|setState|useState/)
  assert.equal((readFileSync(join(dir, '../../components/crewmate/ticker.ts'), 'utf8').match(/requestAnimationFrame\(/g) ?? []).length, 2, 'one loop: kick and the loop itself')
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
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.ava-rail,/)
  assert.doesNotMatch(css, /(^|[\s,])\.pb\b/m)
  assert.match(readFileSync(join(dir, '../../styles.css'), 'utf8'), /html\.blurred \*, html\.blurred \*::before/)
})

test('plugin sources are display only: no network, no api calls', () => {
  for (const f of readdirSync(dir).filter((f) => /\.(ts|tsx|css)$/.test(f))) {
    const src = readFileSync(join(dir, f), 'utf8').replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '')
    for (const bad of [/\bfetch\b/, /XMLHttpRequest/, /WebSocket/, /\bapi\./, /https?:\/\//]) assert.doesNotMatch(src, bad, `${f} ${bad}`)
  }
})

test('rail avatar css: only the wrapper moves (hover lean, bounce); the character animates itself', () => {
  const css = readFileSync(join(dir, 'avatar.css'), 'utf8')
  assert.match(css, /\.ava-rail\[data-bounce="1"\]/)
  assert.doesNotMatch(css, /\.ava-orbit|preserve-3d/)
})
