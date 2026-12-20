import assert from 'node:assert/strict'
import { test } from 'node:test'
import { updateCheckout, type UpdateIO } from './update.js'

const io = (o: { dirty?: boolean; head?: string; remote?: string; ancestor?: boolean; changed?: string; comes?: boolean }) => {
  const calls: string[] = []
  const x: UpdateIO = {
    git: async (a) => { calls.push(a.join(' ')); if (a[0] === 'status') return o.dirty ? ' M a' : ''; if (a[0] === 'rev-parse') return a[1] === 'HEAD' ? (o.head ?? 'aaa') : (o.remote ?? 'bbb'); if (a[0] === 'merge-base') { if (o.ancestor === false) throw new Error('no'); return '' } if (a[0] === 'diff') return o.changed ?? 'x.ts'; return '' },
    install: async () => { calls.push('install') }, restart: async () => { calls.push('restart'); return o.comes !== false }, log: () => {},
  }
  return { x, calls }
}

test('update: fast-forwards, installs when the lockfile changed, restarts', async () => {
  const { x, calls } = io({ changed: 'pnpm-lock.yaml\nx.ts' })
  assert.deepEqual(await updateCheckout(x), { kind: 'updated', from: 'aaa', to: 'bbb' })
  assert.ok(calls.includes('merge --ff-only bbb') && calls.includes('install') && calls.includes('restart'))
})
test('update: nothing to do, local changes and non-ancestors are left alone', async () => {
  assert.deepEqual(await updateCheckout(io({ remote: 'aaa' }).x), { kind: 'current', head: 'aaa' })
  assert.equal((await updateCheckout(io({ dirty: true }).x)).kind, 'refused')
  const r = io({ ancestor: false })
  assert.equal((await updateCheckout(r.x)).kind, 'refused')
  assert.ok(!r.calls.some((c) => c.startsWith('merge ')))
})
test('update: a daemon that does not come back rolls the checkout back', async () => {
  const { x, calls } = io({ comes: false })
  assert.equal((await updateCheckout(x)).kind, 'rolled-back')
  assert.ok(calls.includes('reset --keep aaa'))
})
