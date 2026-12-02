import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { loadConfig } from './config.js'
import { createCtx } from './ctx.js'
import { FakeClaude } from './testutil.js'

test('retrieval and transcriber default to local (no OpenAI key route, with or without an env key); explicit choices stick', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'slotdef-'))
  const had = process.env.OPENAI_API_KEY
  delete process.env.OPENAI_API_KEY
  try {
    const ctx = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, root) })
    assert.equal(ctx.slots.chosen('retrieval'), 'local')
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
    process.env.OPENAI_API_KEY = 'sk-test-ignored' // a key in the environment no longer picks OpenAI: there is no key route
    assert.equal(ctx.slots.chosen('retrieval'), 'local')
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
    ctx.settings.put({ capabilities: { retrieval: 'local' } }, 'owner')
    assert.equal(ctx.slots.chosen('retrieval'), 'local')
    ctx.settings.put({ capabilities: { transcriber: 'local' } }, 'owner')
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
  } finally { if (had) process.env.OPENAI_API_KEY = had; fs.rmSync(root, { recursive: true, force: true }) }
})
