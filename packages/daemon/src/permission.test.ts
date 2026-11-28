import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AuthorizedBy, LocalAction, PermissionLevel } from '@boathouse/protocol'
import { decide } from './permission.js'

const actions: LocalAction[] = ['run-command', 'read-file', 'list-directory', 'write-file']
const by: (AuthorizedBy | undefined)[] = ['approval', 'skip', 'standing', 'auto-review', undefined]
const perms: PermissionLevel[] = ['never', 'ask', 'always']
const ceilings: (PermissionLevel | undefined)[] = [undefined, ...perms]
const rank = { never: 0, ask: 1, always: 2 }

test('permission matrix incl. ceiling', () => {
  for (const p of perms)
    for (const c of ceilings)
      for (const a of actions)
        for (const b of by) {
          const eff = c && rank[c] < rank[p] ? c : p
          const want = eff === 'always' || (eff === 'ask' && (b === 'approval' || b === 'skip'))
          const d = decide(a, b, { localToolPermission: p, localToolPermissionCeiling: c })
          assert.equal(d.allow, want, `${p}/${c}/${a}/${b}`)
        }
})

test('ask refusal message', () => {
  const d = decide('run-command', 'standing', { localToolPermission: 'ask' })
  assert.equal(d.allow, false)
  assert.match((d as { reason: string }).reason, /Ask every time.*Act on its own/)
})

test('ceiling never beats always+approval', () => {
  assert.equal(decide('read-file', 'approval', { localToolPermission: 'always', localToolPermissionCeiling: 'never' }).allow, false)
})

test('messages actions: never refuses both; reads otherwise allowed; sends need approval even under always', () => {
  const by2: (AuthorizedBy | undefined)[] = ['approval', 'skip', 'standing', 'auto-review', undefined]
  for (const p of perms) for (const c of ceilings) for (const b of by2) {
    const eff = c && rank[c] < rank[p] ? c : p
    assert.equal(decide('read-messages', b, { localToolPermission: p, localToolPermissionCeiling: c }).allow, eff !== 'never', `read ${p}/${c}/${b}`)
    assert.equal(decide('send-message', b, { localToolPermission: p, localToolPermissionCeiling: c }).allow, eff !== 'never' && b === 'approval', `send ${p}/${c}/${b}`)
  }
})

test('read-desktop: allowed on Ask for any caller, refused only on Never (ceiling included)', () => {
  for (const p of perms) for (const c of ceilings) for (const b of by) {
    const eff = c && rank[c] < rank[p] ? c : p
    assert.equal(decide('read-desktop', b, { localToolPermission: p, localToolPermissionCeiling: c }).allow, eff !== 'never', `${p}/${c}/${b}`)
  }
})

test('act-desktop is decided exactly like run-command', () => {
  for (const p of perms) for (const c of ceilings) for (const b of by) {
    const set = { localToolPermission: p, localToolPermissionCeiling: c }
    assert.deepEqual(decide('act-desktop', b, set), decide('run-command', b, set), `${p}/${c}/${b}`)
  }
})
