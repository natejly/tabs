import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readIntent } from './intent.js'

const r = (i: Record<string, string>, on: 'claude-code' | 'opencode' | 'codex' | 'cursor' = 'claude-code') => readIntent(i, on)

test('engine words: names, spellings and brands map; an unknown word is a note, never an error', () => {
  for (const [w, id] of [['codex', 'codex'], ['Use Codex', 'codex'], ['OpenAI', 'codex'], ['chatgpt', 'codex'], ['cursor', 'cursor'], ['Use Cursor', 'cursor'], ['cursor agent', 'cursor'], ['opencode', 'opencode'], ['open code', 'opencode'], ['claude', 'claude-code'], ['Claude Code', 'claude-code']] as const) assert.equal(r({ engine: w }).engine, id, w)
  for (const w of ['default', 'whatever', '']) assert.deepEqual([r({ engine: w }).engine, r({ engine: w }).notes], [undefined, []], w)
  const u = r({ engine: 'windsurf' })
  assert.equal(u.engine, undefined)
  assert.match(u.notes[0]!, /did not know the engine "windsurf".*uses the default/)
})

test('effort words: levels, phrases, and the default; Claude Code only', () => {
  for (const [w, e] of [['go hard', 'high'], ['think harder', 'high'], ['thorough', 'high'], ['high', 'high'], ['quick', 'low'], ['low', 'low'], ['max', 'max'], ['ultrathink', 'max'], ['extra high', 'xhigh'], ['xhigh', 'xhigh']] as const) assert.equal(r({ effort: w }).effort, e, w)
  assert.deepEqual([r({ effort: 'normal' }).effort, r({ effort: 'normal' }).notes], [undefined, []])
  assert.match(r({ effort: 'sideways' }).notes[0]!, /did not know the effort "sideways"/)
  assert.deepEqual([r({ effort: 'high' }, 'codex').effort, r({ effort: 'high', engine: 'opencode' }).effort], [undefined, undefined])
  assert.match(r({ effort: 'high' }, 'codex').notes[0]!, /Codex has no effort setting/)
  assert.match(r({ effort: 'high', engine: 'cursor' }).notes[0]!, /Cursor has no effort setting/)
})

test('model words: aliases and ids pass, another engine\'s ids pass, a Claude alias on another engine and junk are notes', () => {
  assert.equal(r({ model: 'opus' }).model, 'opus')
  assert.equal(r({ model: 'use Sonnet 5' }).model, 'sonnet')
  assert.equal(r({ model: 'claude-opus-5-5' }).model, 'claude-opus-5-5')
  assert.equal(r({ model: 'default' }).model, undefined)
  assert.match(r({ model: 'zorp-9000' }).notes[0]!, /did not know the model "zorp-9000"/)
  assert.equal(r({ model: 'gpt-5-codex', engine: 'codex' }).model, 'gpt-5-codex')
  assert.equal(r({ model: 'anthropic/claude-sonnet-5-5', engine: 'opencode' }).model, 'anthropic/claude-sonnet-5-5')
  const c = r({ model: 'opus', engine: 'codex' })
  assert.equal(c.model, undefined)
  assert.match(c.notes[0]!, /Codex picks its own model/)
  assert.equal(r({ model: 'opus' }, 'codex').model, undefined) // the Bot's default engine counts too
})
