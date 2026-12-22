import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pickSession, readIntent, switchPhrase } from './intent.js'

test('pickSession: a unique id prefix (the short id a Bot quotes) picks that session; an ambiguous or too short one does not', () => {
  const mk = (id: string, title: string) => ({ id, title, repoId: 'r', state: 'idle', createdAt: 1, discardedAt: undefined }) as never
  const pool = [mk('5d751e69-67a6-4ff6-95a0-aa237621dfba', 'A'), mk('5d751e70-0000-4000-8000-000000000000', 'B'), mk('78e65393-f0ce-415d-8142-9ea802962bbe', 'C')]
  const pick = (w: string) => pickSession({} as never, 'bot', w, { pool })
  assert.equal((pick('78e65393') as { s: { title: string } }).s.title, 'C')
  assert.equal((pick('5d751e69') as { s: { title: string } }).s.title, 'A')
  assert.match((pick('5d751e') as { ask: string }).ask, /No session matches/) // two ids share it
  assert.match((pick('78e6') as { ask: string }).ask, /No session matches/) // too short to trust
})

const r = (i: Record<string, string>, on: 'claude-code' | 'codex' = 'claude-code') => readIntent(i, on)

test('engine words: names, spellings and brands map; an unknown word is a note, never an error', () => {
  for (const [w, id] of [['codex', 'codex'], ['Use Codex', 'codex'], ['OpenAI', 'codex'], ['chatgpt', 'codex'], ['claude', 'claude-code'], ['Claude Code', 'claude-code']] as const) assert.equal(r({ engine: w }).engine, id, w)
  for (const [w, id] of [['grok', 'grok'], ['Grok CLI', 'grok'], ['grok-cli', 'grok'], ['cursor', 'cursor-cli'], ['Cursor agent', 'cursor-cli'], ['cursor-agent', 'cursor-cli']] as const) assert.equal(r({ engine: w }).engine, id, w) // grok is its own engine; cursor stays cursor-cli
  assert.equal(r({ engine: 'grok', model: 'grok-4.7' }).model, 'grok-4.7')
  assert.deepEqual(switchPhrase('continue this on grok'), { engine: 'grok' })
  assert.deepEqual(switchPhrase('switch it to cursor with grok-4.7'), { engine: 'cursor', model: 'grok-4.7' })
  for (const w of ['default', 'whatever', '']) assert.deepEqual([r({ engine: w }).engine, r({ engine: w }).notes], [undefined, []], w)
  const u = r({ engine: 'windsurf' })
  assert.equal(u.engine, undefined)
  assert.match(u.notes[0]!, /did not know the engine "windsurf".*uses the default/)
})

test('effort words: levels, phrases, and the default; Claude Code only', () => {
  for (const [w, e] of [['go hard', 'high'], ['think harder', 'high'], ['thorough', 'high'], ['high', 'high'], ['quick', 'low'], ['low', 'low'], ['max', 'max'], ['ultrathink', 'max'], ['extra high', 'xhigh'], ['xhigh', 'xhigh']] as const) assert.equal(r({ effort: w }).effort, e, w)
  assert.deepEqual([r({ effort: 'normal' }).effort, r({ effort: 'normal' }).notes], [undefined, []])
  assert.match(r({ effort: 'sideways' }).notes[0]!, /did not know the effort "sideways"/)
  assert.deepEqual([r({ effort: 'high' }, 'codex').effort, r({ effort: 'high', engine: 'codex' }).effort], [undefined, undefined])
  assert.match(r({ effort: 'high' }, 'codex').notes[0]!, /Codex has no effort setting/)
})

test('model words: aliases and ids pass, another engine\'s ids pass, a Claude alias on another engine and junk are notes', () => {
  assert.equal(r({ model: 'opus' }).model, 'opus')
  assert.equal(r({ model: 'use Sonnet 5' }).model, 'claude-sonnet-5') // a named version is that exact model, never the family alias
  assert.equal(r({ model: 'claude-opus-5-5' }).model, 'claude-opus-5-5')
  assert.equal(r({ model: 'opus 5.5' }).model, 'claude-opus-5-5')
  assert.equal(r({ model: 'Opus 5.6' }).model, 'claude-opus-5-6')
  assert.equal(r({ model: 'opus 9.9' }).model, 'claude-opus-9-9') // a version no list holds is still asked for exactly: Claude Code refuses it by name, nothing runs in its place
  assert.equal(r({ model: 'default' }).model, undefined)
  assert.equal(r({ model: 'fable' }).model, 'fable')
  assert.equal(r({ model: 'Fable 5.2' }).model, 'claude-fable-5-2')
  assert.equal(r({ model: 'claude-fable-5-2' }).model, 'claude-fable-5-2')
  assert.match(r({ model: 'zorp-9000' }).notes[0]!, /did not know the model "zorp-9000"/)
  assert.equal(r({ model: 'gpt-5-codex', engine: 'codex' }).model, 'gpt-5-codex')
  const c = r({ model: 'opus', engine: 'codex' })
  assert.equal(c.model, undefined)
  assert.match(c.notes[0]!, /Codex picks its own model/)
  assert.equal(r({ model: 'opus' }, 'codex').model, undefined) // the Bot's default engine counts too
})
