import test from 'node:test'
import assert from 'node:assert/strict'
import { rankSkills, skillAt, skillExpandAt, skillForEngine, skillTokens, type EngineCommand } from './index.js'

const sk = (name: string, desc = '', extra: Partial<EngineCommand> = {}): EngineCommand => ({ name, desc, source: 'skill', scope: 'user', ...extra })

test('dollar and colon words are read at the caret only after a space or the start', () => {
  assert.deepEqual(skillAt('fix $re', 7), { start: 4, query: 're' })
  assert.equal(skillAt('cost$5', 6), undefined)
  assert.deepEqual(skillExpandAt('use :rev', 8), { start: 4, query: 'rev' })
  assert.equal(skillExpandAt('http://x', 8), undefined)
})

test('skills rank by name then description; hidden and agent-only never show', () => {
  const l = [sk('code-review', 'Review code'), sk('review', 'x'), sk('lint', 'checks review rules'), sk('secret', 'review', { invoke: 'agent' }), sk('gone', 'review')]
  assert.deepEqual(rankSkills(l, 'review', ['gone']).map((c) => c.name), ['review', 'code-review', 'lint'])
})

test('a leading $name becomes /name for Claude Code only, and only for a listed skill', () => {
  assert.equal(skillForEngine('$review the diff', 'claude-code', ['review']), '/review the diff')
  assert.equal(skillForEngine('$review the diff', 'codex', ['review']), '$review the diff')
  assert.equal(skillForEngine('$nope x', undefined, ['review']), '$nope x')
  assert.deepEqual(skillTokens('a $review b $review $x', ['review']), ['review'])
})
