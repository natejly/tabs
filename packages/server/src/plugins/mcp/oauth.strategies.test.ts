import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accountLabel, cleanLabel } from './oauth.js'

// INT-4: the pure parts of the account label. The fetch tee, strategies and revoke results run end to end in integrations/lifecycle.test.ts.
const jwt = (c: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(c)).toString('base64url')}.s`

test('accountLabel: the fixed allow-list, workspace before person, strings only', () => {
  assert.equal(accountLabel({ workspace_name: 'W', team: { name: 'T' }, user: 'U' }), 'W')
  assert.equal(accountLabel({ team: { name: 'T' }, authed_user: { name: 'N' } }), 'T')
  assert.equal(accountLabel({ authed_user: { name: 'N', email: 'e@x.io' } }), 'N')
  assert.equal(accountLabel({ authed_user: { email: 'e@x.io' } }), 'e@x.io')
  assert.equal(accountLabel({ id_token: jwt({ preferred_username: 'pu' }) }), 'pu')
  assert.equal(accountLabel({ team: { name: 42 }, workspace: { name: ['x'] }, access_token: 'secret-token' }), undefined)
  assert.equal(accountLabel({ id_token: 'not.a.jwt' }), undefined)
  assert.equal(accountLabel(null), undefined)
  assert.equal(accountLabel('team'), undefined)
})

test('cleanLabel: control and bidi characters become spaces, one line, at most 80', () => {
  assert.equal(cleanLabel('a‮b\u0000c\n\nd'), 'a b c d')
  assert.equal(cleanLabel('x'.repeat(200)).length, 80)
  assert.equal(cleanLabel('<b>hi</b>'), '<b>hi</b>') // markup is the renderer's to show as text
})
