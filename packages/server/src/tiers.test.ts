import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_MODEL, DEFAULT_VOICE_SETTINGS, REVIEWER_MODEL } from '@boathouse/protocol'
import { storeKey } from './providers/keys.js'
import { tierModel } from './providers/models.js'
import { FakeClaude, makeCtx } from './testutil.js'

test('tierModel maps each provider to medium and low', () => {
  assert.equal(tierModel('anthropic', 'medium'), 'anthropic:claude-opus-5-5')
  assert.equal(tierModel('anthropic', 'low'), 'anthropic:claude-sonnet-5-5')
  assert.equal(tierModel('claude-cli', 'medium'), 'claude-cli:claude-opus-5-5')
  assert.equal(tierModel('claude-cli', 'low'), 'claude-cli:claude-sonnet-5-5')
  assert.equal(tierModel('openai', 'medium'), 'openai:gpt-6.1-terra')
  assert.equal(tierModel('openai', 'low'), 'openai:gpt-6.1-terra')
})

test('voice defaults use the pipeline', () => {
  assert.equal(DEFAULT_VOICE_SETTINGS.engine, 'openai')
  assert.equal(DEFAULT_VOICE_SETTINGS.talkMode, 'standard')
  assert.equal(DEFAULT_VOICE_SETTINGS.handsFree, 'always')
  assert.equal(DEFAULT_VOICE_SETTINGS.stt, 'auto')
  assert.equal(DEFAULT_VOICE_SETTINGS.tts, 'auto')
  assert.equal(DEFAULT_VOICE_SETTINGS.wake, false)
})

test('lowModel follows the Bot provider; an explicit reviewer pick wins', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const a = ctx.agents.ensureMain()
  const env = { k: process.env.OPENAI_API_KEY }
  delete process.env.OPENAI_API_KEY
  try {
    assert.equal(ctx.settings.lowModel(a), 'anthropic:claude-sonnet-5-5')
    assert.equal(ctx.settings.lowModel({ ...a, model: 'openai:gpt-6.1-sol' }), 'openai:gpt-6.1-terra')
    assert.equal(ctx.settings.lowModel({ ...a, model: 'claude-cli:claude-opus-5-5' }), 'claude-cli:claude-sonnet-5-5')
    assert.equal(ctx.settings.modelFor({ ...a, model: '' }), DEFAULT_MODEL) // '' = default
    ctx.settings.put({ reviewerModel: 'openai:gpt-6-luna' }, 'owner')
    assert.equal(ctx.settings.lowModel(a), 'openai:gpt-6-luna')
  } finally { if (env.k) process.env.OPENAI_API_KEY = env.k; cleanup() }
})

test('untouched default model follows the only connected provider; explicit picks do not', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const a = ctx.agents.ensureMain()
  const saved = { ...process.env }
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN; delete process.env.OPENAI_API_KEY
  try {
    storeKey(ctx, 'openai', 'sk-test-1234')
    if (!ctx.settings.keyed!('anthropic')) {
      assert.equal(ctx.settings.modelFor(a), 'openai:gpt-6.1-terra')
      assert.equal(ctx.settings.lowModel(a), 'openai:gpt-6.1-terra')
      ctx.settings.put({ model: 'anthropic:claude-sonnet-5-5' }, 'owner') // the old untouched default also follows
      assert.equal(ctx.settings.modelFor(a), 'openai:gpt-6.1-terra')
      assert.equal(ctx.settings.modelFor({ ...a, model: 'anthropic:claude-opus-5' }), 'anthropic:claude-opus-5')
    }
  } finally { Object.assign(process.env, saved); cleanup() }
})
