// Automatic context compaction is on out of the box in Bot chats and in Claude Code and Codex coding sessions: these pin the shipped defaults.
// The behaviour behind each default is tested where it lives (ctxtree.test.ts, contextsettings.test.ts, claude-plan/client.test.ts, claude-code/parity.test.ts S24/C30/C30b).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CONTEXT_PRESETS, DEFAULT_LOOP, DEFAULT_SETTINGS } from '@boathouse/protocol'
import { ccArgs, ccSettings, sdkCcOptions } from './claude-code/ccopts.js'
import { appServerArgs } from './codex-cli/cli.js'
import { profileConfig } from './codex-cli/profile.js'

const COMPACT = /compact/i

test('Bot chats: compaction ships on, in every preset, and folding is left to its per-provider default', () => {
  assert.equal(DEFAULT_LOOP.compaction, true)
  assert.equal(DEFAULT_SETTINGS.loop.compaction, true)
  for (const [id, p] of Object.entries(CONTEXT_PRESETS)) assert.equal(p.compaction, true, id)
  assert.equal(DEFAULT_SETTINGS.loop.ctxtree, undefined) // unset = on wherever the provider does not compact itself (ctxtree.test.ts)
})

test('Claude Code: by default Tabs passes nothing about auto-compact, so Claude Code\'s own (on) applies', () => {
  assert.equal(DEFAULT_SETTINGS.codeAutoCompact, 0) // 0 = no threshold of ours
  assert.equal(DEFAULT_SETTINGS.codeIdleCompaction, 'never') // the idle compaction is an extra the owner opts into
  const o = { plain: false, cardHint: '' }
  assert.deepEqual(sdkCcOptions(undefined, {}, { first: true }), {})
  assert.equal(ccSettings(undefined), undefined)
  assert.deepEqual(ccArgs(undefined, o), [])
  // A session with other options of its own still says nothing about compaction.
  const cc = { mode: 'plan' as const, outputStyle: 'Learning', sandbox: true }
  assert.doesNotMatch(JSON.stringify(sdkCcOptions(cc, {}, { first: true })), COMPACT)
  assert.doesNotMatch(JSON.stringify(ccSettings(cc)), COMPACT)
  assert.doesNotMatch(ccArgs(cc, o).join(' '), COMPACT)
})

test('Claude Code: an explicit auto-compact choice reaches the SDK and the terminal as given', () => {
  for (const v of ['auto', 400_000] as const) {
    assert.deepEqual(sdkCcOptions({ autocompact: v }, {}, { first: true }), { extraArgs: { autocompact: String(v) } })
    assert.deepEqual(ccArgs({ autocompact: v }, { plain: false, cardHint: '' }), ['--autocompact', String(v)])
  }
})

test('Codex: neither the app-server command line nor the thread config touches Codex\'s own auto-compaction', () => {
  for (const isolate of [true, false]) assert.doesNotMatch(appServerArgs(isolate).join(' '), COMPACT)
  for (const remote of [true, false]) assert.doesNotMatch(Object.keys(profileConfig('/data', '/home/u', [], remote)).join(' '), COMPACT)
})
