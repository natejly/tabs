import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_MODEL, NEEDS_UNATTENDED_MODEL, REVIEWER_MODEL } from '@boathouse/protocol'
import { NeedsUnattendedModel, describeApiError, type ClaudeClient } from '../claude.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { backgroundChoices, unattendedAgent } from './background.js'

const planGate = (m: string, s: string) => !(/^claude-cli:/.test(m) && !['user', 'task', 'triage'].includes(s))
const gated = () => Object.assign(new FakeClaude([]), { runsUnattended: planGate }) as unknown as ClaudeClient

test('the typed error carries a stable code, whatever its words', () => {
  const e = new NeedsUnattendedModel('anything')
  assert.equal(describeApiError(e).code, NEEDS_UNATTENDED_MODEL)
})


test('backgroundChoices offers connected models that can run unattended (plan and Cursor/Grok models are left out when they cannot)', async () => {
  const { ctx, cleanup } = makeCtx(gated())
  try {
    const r = await backgroundChoices(ctx)
    assert.ok(r.options.every((o) => !/^(cursor|grok|claude-cli):/.test(o.id)))
  } finally { cleanup() }
})
