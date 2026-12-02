import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { LEGACY_PLUGINS } from './plugins/builtin.js'
import { providerOf } from './providers/models.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { addMac, FakeClaude, makeCtx } from './testutil.js'

/**
 * Golden: the exact tool params and system blocks a legacy-plugin Bot sends, per model provider. Refactors that must not change
 * request bytes (slots, plugin moves) leave this file untouched; an intended change regenerates it with UPDATE_GOLDEN=1 and the
 * diff is reviewed. Nothing time- or id-dependent is in these blocks (no memories, files or skills; BRAVE_API_KEY is cleared).
 */
const FILE = new URL('./snapshot.golden.json', import.meta.url)
// The providers a request can reach now: the Claude plan (every Bot's default) and the ChatGPT login. The Anthropic API and Fireworks goldens went with the API-key route.
const MODELS = { 'claude-cli': 'claude-cli:claude-sonnet-5-5', openai: 'openai:gpt-6.1-sol' }

test('snapshot golden: params and system blocks per model provider', async () => {
  const brave = process.env.BRAVE_API_KEY
  delete process.env.BRAVE_API_KEY
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  addMac(ctx) // host tools need a computer online
  ctx.settings.put({ loop: { toolSearch: 'auto' } }, 'owner') // the shipped default (makeCtx turns search off)
  try {
    const out: Record<string, unknown> = {}
    for (const [name, model] of Object.entries(MODELS)) {
      ctx.settings.put({ model }, 'owner')
      const agent = ctx.agents.update(ctx.agents.ensureMain().id, { name: 'Golden', emoji: '🤖', instructions: 'Be golden.', plugins: LEGACY_PLUGINS })
      const snap = buildSnapshot(ctx, agent, { provider: providerOf(model) })
      out[name] = { params: snap.params, system: (await buildSystem(ctx, agent, snap)).map((b) => b.text) }
    }
    const json = JSON.stringify(out, null, 2) + '\n'
    if (process.env.UPDATE_GOLDEN) fs.writeFileSync(FILE, json)
    assert.equal(json, fs.readFileSync(FILE, 'utf8'), 'request bytes changed; if intended, regenerate with UPDATE_GOLDEN=1')
  } finally {
    if (brave !== undefined) process.env.BRAVE_API_KEY = brave
    cleanup()
  }
})
