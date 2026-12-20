import assert from 'node:assert/strict'
import test from 'node:test'
import { removeAgentCredits } from './credits.js'

test('agent trailers and generated-by lines go; humans, code and fences stay', () => {
  const msg = 'fix: a\n\nbody\n\n* more\n\n🤖 Generated with Claude Code\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nCo-authored-by: Ann <ann@example.com>\n\n```\nCo-Authored-By: Claude <noreply@anthropic.com>\n```\n    Co-Authored-By: Codex <codex@openai.com>\n'
  assert.equal(removeAgentCredits(msg), 'fix: a\n\nbody\n\n* more\n\nCo-authored-by: Ann <ann@example.com>\n\n```\nCo-Authored-By: Claude <noreply@anthropic.com>\n```\n    Co-Authored-By: Codex <codex@openai.com>')
  assert.equal(removeAgentCredits('x\n\nCo-authored-by: Someone <noreply@github.com>'), 'x\n\nCo-authored-by: Someone <noreply@github.com>') // GitHub's generic address is not an agent
  assert.equal(removeAgentCredits('x\n\nCo-authored-by: Copilot <noreply@github.com>'), 'x')
  assert.equal(removeAgentCredits('x\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)'), 'x') // link-form footer
  assert.equal(removeAgentCredits('x\n\n'), 'x\n\n') // untouched when nothing is removed
})
