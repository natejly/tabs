import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sampleSuggestion } from './suggest.js'

test('a Codex suggestion is the sampled text, and nothing when there is none or the CLI is old', async () => {
  const asked: string[] = []
  assert.equal(await sampleSuggestion(async (m, p) => { asked.push(`${m} ${String(p.expectedTurnId)}`); return { text: ' Run the tests ' } }, 't', 'u1'), 'Run the tests')
  assert.deepEqual(asked, ['thread/sample u1'])
  assert.equal(await sampleSuggestion(async () => ({ text: '…' }), 't', 'u'), '')
  assert.equal(await sampleSuggestion(async () => { throw new Error('method not found') }, 't', 'u'), '')
})
