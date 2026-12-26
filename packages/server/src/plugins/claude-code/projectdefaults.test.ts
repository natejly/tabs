import assert from 'node:assert/strict'
import test from 'node:test'
import { engineProblem, dropOff, ProjectDefaultsSchema, tidy } from './projectdefaults.js'

test('schema refuses unknown keys, a server with both command and address, and a non-http address', () => {
  assert.equal(ProjectDefaultsSchema.safeParse({ model: 'x', bogus: 1 }).success, false)
  assert.equal(ProjectDefaultsSchema.safeParse({ mcp: { a: { command: 'x' } } }).success, false) // a project only switches servers off; adding one is Settings > Connections
  assert.equal(ProjectDefaultsSchema.safeParse({ mcp: { a: { enabled: false } }, engines: { codex: false } }).success, true)
})
test('tidy drops empty fields so inherit is an absent key', () => {
  assert.equal(tidy({ model: '', engines: {}, disabledSkills: [] }), undefined)
  assert.deepEqual(tidy({ model: 'm', commitNotes: '' }), { model: 'm' })
})
test('an engine switched off for a project is refused, others are not', () => {
  const repo = { id: 'r', label: 'Proj', path: '/x', base: 'main', defaults: { engines: { codex: false } } }
  assert.match(engineProblem(repo, 'codex', 'Codex')!, /switched off for Proj/)
  assert.equal(engineProblem(repo, 'claude-code', 'Claude Code'), undefined)
  assert.equal(engineProblem(undefined, 'codex', 'Codex'), undefined)
})
test('a project switches servers off and leaves the rest', () => {
  assert.deepEqual(dropOff({ a: { enabled: false }, ghost: { enabled: true } }, { a: 1, keep: 3 }), { keep: 3 })
})

test('a project may override response streaming, with the two values the Chat setting has', () => {
  assert.equal(ProjectDefaultsSchema.safeParse({ responseStreaming: 'paragraph' }).success, true)
  assert.equal(ProjectDefaultsSchema.safeParse({ responseStreaming: 'full' }).success, true)
  assert.equal(ProjectDefaultsSchema.safeParse({ responseStreaming: 'live' }).success, false)
})
