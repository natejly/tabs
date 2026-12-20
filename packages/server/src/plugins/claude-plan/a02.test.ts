import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isTransient } from '../../claude.js'
import { ProviderError } from '../../providers/wire.js'
import { PLAN_LIMIT_RE, fp } from './client.js'

test('fp ignores the ctxtree fold reminder', () => {
  const m = (extra: unknown[]) => [{ role: 'user', content: [{ type: 'text', text: 'hi' }, ...extra] }] as never
  assert.equal(fp(m([])), fp(m([{ type: 'text', text: '<ctx-nudge/>\nAbout 40k tokens are ready to fold.' }])))
})

test('plan-limit wording: only real limit messages stop the plan', () => {
  assert.ok(PLAN_LIMIT_RE.test('Claude AI usage limit reached|1700000000'))
  assert.ok(PLAN_LIMIT_RE.test("You've hit your limit"))
  assert.ok(!PLAN_LIMIT_RE.test('Prompt is too long: context limit of the model'))
  assert.ok(!PLAN_LIMIT_RE.test('tool input exceeded the size limit'))
})

test('a coded CLI error is not transient', () => {
  assert.ok(!isTransient(new ProviderError('Claude plan', undefined, 'x', { code: 'cli_error' })))
})
