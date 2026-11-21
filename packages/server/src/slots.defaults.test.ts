import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { loadConfig } from './config.js'
import { createCtx } from './ctx.js'
import { storeKey } from './providers/keys.js'
import { FakeClaude } from './testutil.js'

test('retrieval and transcriber default to OpenAI with a key, local without; explicit choices stick', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'slotdef-'))
  const had = process.env.OPENAI_API_KEY
  delete process.env.OPENAI_API_KEY
  try {
    const ctx = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, root) })
    assert.equal(ctx.slots.chosen('retrieval'), 'local')
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
    storeKey(ctx, 'openai', 'sk-test-1234')
    assert.equal(ctx.slots.chosen('retrieval'), 'openai')
    assert.equal(ctx.slots.chosen('transcriber'), 'openai')
    ctx.settings.put({ capabilities: { retrieval: 'local' } }, 'owner')
    assert.equal(ctx.slots.chosen('retrieval'), 'local')
    ctx.settings.put({ capabilities: { transcriber: 'local' } }, 'owner')
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
  } finally { if (had) process.env.OPENAI_API_KEY = had; fs.rmSync(root, { recursive: true, force: true }) }
})
