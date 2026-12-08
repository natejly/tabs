import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Trace } from './trace.js'

test('trace appends JSONL, rotates by size, and tails across the boundary', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-'))
  try {
    const t = new Trace(dir, 80)
    t.event({ type: 'step', n: 1 })
    t.event({ type: 'step', n: 2 })
    t.event({ type: 'model', model: 'm', latencyMs: 3, costUsd: 0 })
    const lines = t.tail(10)
    assert.ok(lines.length >= 2)
    assert.equal(JSON.parse(lines.at(-1)!).type, 'model')
    const logs = fs.readdirSync(path.join(dir, 'logs'))
    assert.ok(logs.includes('loop.jsonl'))
    assert.ok(logs.some((f) => f === 'loop.1.jsonl'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
