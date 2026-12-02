import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

// Root cause of "Cmd+T tabs never render / docs stuck on Loading": every kept-alive Chat (up to 8 visited Bots) and every kept tab held its own EventSource while hidden.
// Chromium allows 6 connections per origin over HTTP/1.1, so the 6th stream starved every fetch (the doc, a session's transcript) forever.
// A view that can stay mounted hidden must pass `enabled` (its ViewActive) to useEvents so it holds no stream until it is shown.
const SRC = join(import.meta.dirname, '../renderer/src')
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) && !/\.test\./.test(f) ? [p] : [] })
// The window's one global stream, and the pop-out window (its own process and connection pool, a single stream).
const ALWAYS_ON = ['context.tsx', 'components/PopOut.tsx']

test('every useEvents call site in a view that can stay mounted hidden is gated on `enabled`', () => {
  const bad: string[] = []
  let gated = 0
  for (const f of walk(SRC)) {
    const rel = f.slice(SRC.length + 1)
    if (rel === 'useEvents.ts' || ALWAYS_ON.includes(rel)) continue
    const text = readFileSync(f, 'utf8')
    for (const m of text.matchAll(/\buseEvents\(\s*\{([\s\S]{0,200})/g)) { if (/\benabled:/.test(m[1]!)) gated++; else bad.push(rel) }
  }
  assert.deepEqual(bad, [], 'these hold a stream while hidden')
  assert.ok(gated >= 3, 'Chat, SubagentThread and the Browser approval bar are gated')
})

test('the open chat gates its stream on being shown', () => {
  assert.match(readFileSync(join(SRC, 'components/Chat.tsx'), 'utf8'), /useEvents\(\s*\{\s*enabled: vis,/)
})
