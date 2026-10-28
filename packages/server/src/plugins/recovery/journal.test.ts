import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Journal, type JEntry } from './journal.js'

const tmp = (): string => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'journal-')), 'recovery', 'journal.json')
const entry = (id: string, over: Partial<JEntry> = {}): Omit<JEntry, 'updatedAt'> => ({ id, kind: 'task', title: id, status: 'running', startedAt: 1, data: {}, ...over })

test('round trip: save writes atomically (no tmp left) and load reads it back', () => {
  const file = tmp(), j = new Journal(file)
  j.upsert(entry('task:1'), 10)
  assert.equal(j.save(), true)
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['journal.json'])
  const k = new Journal(file)
  k.load()
  assert.equal(k.get('task:1')?.title, 'task:1')
  assert.equal(k.save(), false) // unchanged: no rewrite
})

test('corrupt or missing file is an empty journal, not a crash', () => {
  const file = tmp()
  const j = new Journal(file)
  j.load()
  assert.equal(j.entries.size, 0)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '[{"id":"x","status"')
  j.load()
  assert.equal(j.entries.size, 0)
  fs.writeFileSync(file, '{"not":"a list"}')
  j.load()
  assert.equal(j.entries.size, 0)
})

test('a failed write never leaves a partial journal: the old file stays whole', () => {
  const file = tmp(), j = new Journal(file)
  j.upsert(entry('task:1'), 1)
  j.save()
  const before = fs.readFileSync(file, 'utf8')
  const rename = fs.renameSync
  fs.renameSync = () => { throw new Error('crash before rename') }
  try { j.upsert(entry('task:2'), 2); assert.throws(() => j.save()) } finally { fs.renameSync = rename }
  assert.equal(fs.readFileSync(file, 'utf8'), before)
})

test('prune drops finished and dismissed entries older than 7 days, keeps the rest', () => {
  const j = new Journal(tmp()), day = 86_400_000, now = 100 * day
  j.upsert(entry('task:old-done', { status: 'finished' }), now - 8 * day)
  j.upsert(entry('task:old-dismissed', { status: 'dismissed' }), now - 8 * day)
  j.upsert(entry('task:new-done', { status: 'finished' }), now - 1 * day)
  j.upsert(entry('task:old-interrupted', { status: 'interrupted' }), now - 8 * day)
  j.prune(now)
  assert.deepEqual([...j.entries.keys()].sort(), ['task:new-done', 'task:old-interrupted'])
})
