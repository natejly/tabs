import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DANGER_IDS, DEFAULT_APPROVAL_MODES, DEFAULT_MODEL, SURFACES, autonomyPatch } from '@boathouse/protocol'
import { FakeBox, FakeClaude, addMac, makeCtx, text, toolUse, waitFor } from './testutil.js' // first: loads the plugin graph in its normal order
import { kvGet, kvSet } from './db.js'
import { SettingsStore } from './settings.js'
import { irreversible } from './checkpoint.js'
import { dangerHit, skipFloor } from './feel.js'
import google from './plugins/google/index.js'
import routines from './plugins/routines/index.js'
import notify from './plugins/notify/index.js'
import { webFetchTool, webSearchTool } from './plugins/web/tools.js'
import { isReversibleConfirm } from './plugins/core/widgets.js'
import { gateDecision, isOutbound, runOwnerTool, surfaceOf, targetOf } from './toolpipeline.js'
import { clearAutoCache } from './automode.js'
import type { ToolDef } from './tools/types.js'
import { runCall, plug } from './autonomy.helper.js'
test('E2: with a key each risky decide-kind call is classified once; plain file writes are not', async () => {
  const mcp = { ...(plug([{ name: 'mcp_x_post', write: true, run: async () => 'ok' }]) as object), id: 'mcp:x' } as never
  const outside = plug([{ name: 'acme_save', write: true, surface: 'writes', run: async () => 'ok' }])
  for (const [name, input, o] of [
    ['host_shell', { command: 'ls ~' }, { mac: true }], ['box_shell', { command: 'ls' }, {}],
    ['mcp_x_post', {}, { plugins: [mcp] }], ['acme_save', { path: '/etc/hosts' }, { plugins: [outside] }],
  ] as [string, Record<string, unknown>, { mac?: boolean; plugins?: never[] }][]) {
    const r = await runCall(name, input, { ...o, key: true })
    assert.deepEqual([r.classified, r.go, r.pending], [1, true, 0], name + JSON.stringify(r))
  }
  const inside = await runCall('file_create', { path: 'notes/a.md', text: 'hi' }, { key: true })
  assert.equal(inside.classified, 0)
  assert.equal(inside.ran, true)
})

test('E2: with no classifier key those calls card with a quiet note on the card, not a separate inbox notice', async () => {
  const mcp = { ...(plug([{ name: 'mcp_x_post', write: true, run: async () => 'ok' }]) as object), id: 'mcp:x' } as never
  const outside = plug([{ name: 'acme_save', write: true, surface: 'writes', run: async () => 'ok' }])
  for (const [name, input, o] of [
    ['host_shell', { command: 'ls ~' }, { mac: true }], ['box_shell', { command: 'ls' }, {}],
    ['mcp_x_post', {}, { plugins: [mcp] }], ['acme_save', { path: '/etc/hosts' }, { plugins: [outside] }],
  ] as [string, Record<string, unknown>, { mac?: boolean; plugins?: never[] }][]) {
    const r = await runCall(name, input, o)
    assert.deepEqual([r.pending, r.ran, r.notices, r.inbox], [1, false, 1, 0], name)
  }
})

// ---- E3: taint gates on shell tools ----
