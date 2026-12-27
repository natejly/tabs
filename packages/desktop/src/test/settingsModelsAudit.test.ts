import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { searchRemoved, searchSettings, settingsEntry } from '@boathouse/protocol'

const rr = (f: string) => readFileSync(new URL(`../renderer/src/${f}`, import.meta.url), 'utf8')

test('a model price is edited on the Usage page only, and Model details keeps a price stored earlier', () => {
  const details = rr('components/ModelDetails.tsx')
  assert.doesNotMatch(details, /Price (in|out) \(USD/)
  assert.match(details, /buildOverride\(\{ contextWindow: num\(ctx\), \.\.\.price, \.\.\.tris \}\)/) // Save keeps it
  assert.match(details, /buildOverride\(price\)/) // so does Reset
  assert.match(rr('pages/UsageModels.tsx'), /const \{ priceIn: _i, priceOut: _o, \.\.\.rest \} = stored/) // a price saved there replaces it
})

test('Models: connect first, then the defaults; no second background-model picker on the Claude card', () => {
  assert.match(rr('pages/SettingsAdvanced.tsx'), /page=\"models\"[^\n]*order: 10, node: <ProvidersSec \/>[^\n]*order: 20, node: <ModelDefaults save=\{props\.save\} \/>[^\n]*order: 30, node: <LocalModels \/>/)
  assert.doesNotMatch(rr('plugins/claude-plan/ClaudePlan.tsx'), /BackgroundModelFix/)
})

test('rows that went away are still found by search', () => {
  assert.equal(settingsEntry('models.plan-fallback'), undefined) // there is no API key to fall back to
  assert.ok(searchRemoved('plan fallback').length)
  for (const [q, id] of [['model aliases', 'usage.model-prices'], ['process history', 'diagnostics.timeline'], ['child processes', 'diagnostics.tree'], ['loop log', 'loop.log'], ['errors by surface', 'rawhealth.errors'], ['check-ins', 'routines.proactive'], ['concierge', 'limits.concierge']] as const) {
    assert.ok(searchSettings(q).some((x) => x.id === id), `${q} -> ${id}`)
  }
  assert.equal(settingsEntry('routines.proactive')?.section, 'general')
})

test('a Bot shows its own interrupted work, not another Bot\'s', () => {
  assert.match(rr('components/BotEditor.tsx'), /<RecoveryPanel setting="routines\.recovery" agentId=\{existing\.id\} \/>/)
  assert.match(rr('components/Recovery.tsx'), /!agentId \|\| !i\.agentId \|\| i\.agentId === agentId/)
})
