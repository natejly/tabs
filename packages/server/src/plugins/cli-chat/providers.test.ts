import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { capsOf } from '../../providers/caps.js'
import { allProviders, setCliChatStatus, usableModels } from '../../providers/keys.js'
import { providerOf, splitModel } from '../../providers/models.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { payerOf } from '../../usage.js'
import { forgetHelp, TEST_BIN as CURSOR_BIN, TEST_HOME as CURSOR_HOME } from '../cursor-cli/cli.js'
import { resetStatus as resetCursor } from '../cursor-cli/status.js'
import { TEST_BIN as GROK_BIN, TEST_HOME as GROK_HOME } from '../grok-cli/cli.js'
import { grokStatus, resetStatus as resetGrok } from '../grok-cli/status.js'

// The Cursor and Grok rows of GET /api/providers come from the status the coding engines already keep: the CLIs here are fakechat.mjs (no network, no model call).
const FAKE = path.join(import.meta.dirname, 'fakechat.mjs')
let dir: string
const wrapper = (flavor: string): string => {
  const p = path.join(dir, `fake-${flavor}`)
  fs.writeFileSync(p, `#!/bin/sh\nFAKECHAT_FLAVOR=${flavor} exec ${process.execPath} ${FAKE} "$@"\n`, { mode: 0o755 })
  return p
}
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-providers-test-'))
  Object.assign(process.env, { [CURSOR_BIN]: wrapper('cursor'), [GROK_BIN]: wrapper('grok'), [CURSOR_HOME]: path.join(dir, 'ch'), [GROK_HOME]: path.join(dir, 'gh') })
})
beforeEach(() => { delete process.env.FAKECHAT_AUTH; process.env[CURSOR_BIN] = wrapper('cursor'); process.env[GROK_BIN] = wrapper('grok'); resetCursor(); resetGrok(); forgetHelp() })
after(() => {
  for (const k of [CURSOR_BIN, GROK_BIN, CURSOR_HOME, GROK_HOME, 'FAKECHAT_AUTH']) delete process.env[k]
  resetCursor(); resetGrok()
  fs.rmSync(dir, { recursive: true, force: true })
})

const find = async (id: string) => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try { const list = await allProviders(ctx); return { list, p: list.find((x) => x.id === id)!, usable: await usableModels(ctx) } } finally { cleanup() }
}

test('signed in: Cursor and Grok are listed next to the Claude plan and ChatGPT, with `cursor:<id>` / `grok:<id>` model ids and no `pays`', async () => {
  const { list, p: cursor, usable } = await find('cursor')
  const grok = list.find((x) => x.id === 'grok')!
  assert.deepEqual(list.map((x) => x.id), ['openai', 'local', 'claude-cli', 'cursor', 'grok'])
  assert.deepEqual([cursor.name, cursor.connected, cursor.source], ['Cursor', true, null])
  assert.deepEqual(cursor.models.map((m) => [m.id, m.label]), [['cursor:auto', 'Auto'], ['cursor:grok-4.7-high', 'Grok 4.7 High'], ['cursor:gpt-5', 'GPT-5']])
  assert.deepEqual([grok.name, grok.connected, grok.source], ['Grok', true, null])
  assert.deepEqual(grok.models.map((m) => m.id), ['grok:grok-4.7', 'grok:grok-4.6'], 'grok\'s `default` pointer is not a model')
  for (const m of [...cursor.models, ...grok.models]) assert.equal(m.pays, undefined, 'unset: an old desktop must not file these under the ChatGPT plan')
  assert.equal(cursor.unavailable, undefined)
  for (const m of ['cursor:auto', 'cursor:gpt-5', 'grok:grok-4.7']) assert.ok(usable.includes(m), m)
})

test('signed out: both are disconnected, list no usable model, and say why on one line', async () => {
  process.env.FAKECHAT_AUTH = 'none'
  const { list, usable } = await find('cursor')
  for (const id of ['cursor', 'grok']) {
    const p = list.find((x) => x.id === id)!
    assert.equal(p.connected, false)
    assert.deepEqual(p.models, [])
    assert.ok(p.unavailable!.length > 0 && p.unavailable!.every((m) => /not signed in/.test(m.unavailable!) && !/\n/.test(m.unavailable!) && m.id.startsWith(`${id}:`)))
  }
  assert.ok(!usable.some((m) => /^(cursor|grok):/.test(m)))
})

test('not installed: disconnected, with the reason', async () => {
  process.env[CURSOR_BIN] = path.join(dir, 'nope')
  process.env[GROK_BIN] = path.join(dir, 'nope')
  const { list } = await find('cursor')
  for (const id of ['cursor', 'grok']) {
    const p = list.find((x) => x.id === id)!
    assert.equal(p.connected, false)
    assert.ok(p.unavailable!.every((m) => /not installed/.test(m.unavailable!)))
  }
})

test('the ids the picker offers survive splitModel: they run their own CLI, not the Claude plan', async () => {
  const { list } = await find('cursor')
  for (const p of list.filter((x) => x.id === 'cursor' || x.id === 'grok')) {
    for (const m of p.models) {
      assert.deepEqual(splitModel(m.id), { provider: p.id, id: m.id.slice(p.id.length + 1) })
      assert.equal(providerOf(m.id), p.id)
    }
  }
})

test('the rest of the server reads a cursor: / grok: model as itself: settings keep it, caps say text and tools, the ledger names the CLI as the payer', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    ctx.settings.put({ model: 'grok:grok-4.7' }, 'owner')
    assert.equal(ctx.settings.modelFor(main), 'grok:grok-4.7', 'a known provider: not replaced by the default')
    ctx.agents.update(main.id, { model: 'cursor:grok-4.7-high' })
    const bot = ctx.agents.get(main.id)!
    assert.equal(ctx.settings.modelFor(bot), 'cursor:grok-4.7-high')
    assert.equal(ctx.settings.lowModel(bot), 'cursor:grok-4.7-high', 'no cheaper sibling: Background stays on the same CLI')
    for (const m of ['cursor:auto', 'grok:grok-4.7']) {
      const c = capsOf(m)
      assert.deepEqual([c.tools, c.vision, c.documents, c.promptCache], [true, false, false, false])
    }
    assert.equal(payerOf('subscription', 'cursor:auto', 'user'), 'cursor')
    assert.equal(payerOf('subscription', 'grok:grok-4.7', 'user'), 'grok')
    assert.equal(payerOf('subscription', 'claude-cli:claude-opus-5-5', 'user'), 'claude_plan')
    assert.equal(payerOf('subscription', 'openai:gpt-5', 'user'), 'chatgpt_plan')
  } finally { cleanup() }
})

// providers/keys.ts imports no plugin: the status comes through the function the CLI plugin registered (the setPlanModels pattern).
test('a registered CLI chat status reaches allProviders', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const models = [{ id: 'm-1', label: 'Model One' }]
  try {
    setCliChatStatus('grok', async () => ({ enabled: true, state: 'ready', models }) as never)
    const grok = (await allProviders(ctx)).find((x) => x.id === 'grok')!
    assert.deepEqual([grok.connected, grok.models.map((m) => m.id)], [true, ['grok:m-1']])
  } finally {
    setCliChatStatus('grok', (c) => grokStatus(c)) // put the plugin's own registration back
    cleanup()
  }
})
