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

test('E1: destructive shell and login clicks raise a card at High; Skip runs them; git status runs unasked', async () => {
  const click = plug([{ name: 'acme_click', write: true, destructive: (i: Record<string, unknown>) => i._sensitive === 'login', run: async () => 'clicked' }])
  const cases: [string, Record<string, unknown>, { mac?: boolean; plugins?: never[] }][] = [
    ['box_shell', { command: 'rm -rf ./build' }, {}],
    ['host_shell', { command: 'git clean -fdx' }, { mac: true }],
    ['host_shell', { command: 'kill -9 1234' }, { mac: true }],
    ['host_shell', { command: "psql -c 'DROP TABLE users'" }, { mac: true }],
    ['acme_click', { _sensitive: 'login' }, { plugins: [click] as never[] }],
  ]
  for (const [name, input, o] of cases) {
    const off = await runCall(name, input, { ...o, auto: false })
    assert.deepEqual([off.pending, off.ran], [1, false], `${name} ${JSON.stringify(input)} Skip off`)
    const on = await runCall(name, input, { ...o, auto: false, skip: true })
    assert.deepEqual([on.pending, on.go], [0, true], `${name} ${JSON.stringify(input)} Skip on ${JSON.stringify(on)}`)
  }
  for (const skip of [false, true]) {
    const r = await runCall('box_shell', { command: 'git status' }, { auto: false, skip })
    assert.deepEqual([r.pending, r.ran], [0, true], `git status skip=${skip}`)
  }
  assert.equal(gateDecision({ decide: true, hit: false, outbound: false, tainted: false, destructive: true, hard: false, planned: true, blocked: false, policy: 'allow' }).kind, 'gate')
})

// ---- E2: Auto vets decide-kind calls on the Mac, shell, MCP and outside the files folder ----

test('"Never allow" rules hold however a call would have run: the Bot decides, always-allow, a standing grant; Skip permissions passes them by', async () => {
  const rules = { autoReview: { allowInstructions: [], blockInstructions: ['Never touch the reports folder'] } }
  const cmd = { command: 'echo hi > reports/a.txt' }
  const plain = await runCall('box_shell', cmd, { auto: false })
  assert.deepEqual([plain.pending, plain.ran], [0, true], 'High runs it when there are no rules')
  // No Background model to ask: the rule cannot be checked, so the owner is asked.
  const unsure = await runCall('box_shell', cmd, { auto: false, settings: rules })
  assert.deepEqual([unsure.pending, unsure.ran], [1, false], 'asks')
  const skip = await runCall('box_shell', cmd, { auto: false, skip: true, settings: rules })
  assert.deepEqual([skip.pending, skip.go], [0, true], 'Skip permissions')
})
