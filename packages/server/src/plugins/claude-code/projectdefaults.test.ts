import assert from 'node:assert/strict'
import test from 'node:test'
import { engineProblem, mergeMcp, ProjectDefaultsSchema, tidy } from './projectdefaults.js'

test('schema refuses unknown keys, a server with both command and address, and a non-http address', () => {
  assert.equal(ProjectDefaultsSchema.safeParse({ model: 'x', bogus: 1 }).success, false)
  assert.equal(ProjectDefaultsSchema.safeParse({ mcp: { a: { command: 'x', url: 'http://y' } } }).success, false)
  assert.equal(ProjectDefaultsSchema.safeParse({ mcp: { a: { url: 'file:///etc' } } }).success, false)
  assert.equal(ProjectDefaultsSchema.safeParse({ mcp: { a: { env: { K: 'v' } } } }).success, false) // no secrets in an override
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
test('project MCP overrides remove, add and replace servers', () => {
  const out = mergeMcp({ a: { enabled: false }, b: { command: 'npx', args: ['s'] }, c: { url: 'https://h/mcp' }, ghost: { enabled: true } }, { a: 1, b: 2, keep: 3 })
  assert.deepEqual(out, { b: { type: 'stdio', command: 'npx', args: ['s'] }, keep: 3, c: { type: 'http', url: 'https://h/mcp' } })
})
