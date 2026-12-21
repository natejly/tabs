import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseSecretRef, secretRefText } from '@boathouse/protocol'
import { FakeBox, FakeClaude, makeCtx } from '../../testutil.js'
import { deps, type OpOptions } from '../vault/secure.js'
import { addProvider, checkRef, derefSecret, listProviders, onProviderRemoved, removeProvider } from './providers.js'

const VALUE = 'sk-live-from-the-fake-op-9f8e7d6c'

test('secret providers: modes sign in through the op env, check never returns the value, removal clears fields', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), new FakeBox())
  const orig = deps.op
  const calls: { ref: string; o: OpOptions }[] = []
  deps.op = async (ref, o = {}) => { calls.push({ ref, o }); if (ref.includes('missing')) throw Object.assign(new Error('x'), { stderr: '[ERROR] 2026/01/01 "missing" isn\'t an item' }); return VALUE }
  try {
    assert.throws(() => addProvider(ctx, { name: 'Bad Name', mode: 'desktop' }), /Name must be/)
    assert.throws(() => addProvider(ctx, { name: 'svc', mode: 'service-account' }), /token/)
    assert.throws(() => addProvider(ctx, { name: 'hub', mode: 'connect', token: 't', host: 'ftp://x' }), /http/)
    addProvider(ctx, { name: 'me', mode: 'desktop', account: 'my.1password.com' })
    addProvider(ctx, { name: 'svc', mode: 'service-account', token: 'ops_secret_token' })
    addProvider(ctx, { name: 'hub', mode: 'connect', host: 'http://connect.test:8080/x', token: 'connect_token' })
    assert.throws(() => addProvider(ctx, { name: 'me', mode: 'desktop' }), /already exists/)
    const list = listProviders(ctx)
    assert.equal(list.length, 3)
    assert.ok(!JSON.stringify(list).includes('ops_secret_token')) // sealed, never returned
    assert.equal(list.find((p) => p.name === 'hub')!.host, 'http://connect.test:8080')

    const ref = 'op://Private/Stripe/key'
    assert.equal(await derefSecret(ctx, 'literal-value'), 'literal-value')
    assert.equal(await derefSecret(ctx, secretRefText('me', ref)), VALUE)
    assert.deepEqual(calls.at(-1), { ref, o: { account: 'my.1password.com' } })
    await derefSecret(ctx, secretRefText('svc', ref))
    assert.deepEqual(calls.at(-1)!.o.env, { OP_SERVICE_ACCOUNT_TOKEN: 'ops_secret_token' })
    await derefSecret(ctx, secretRefText('hub', ref))
    assert.deepEqual(calls.at(-1)!.o.env, { OP_CONNECT_HOST: 'http://connect.test:8080', OP_CONNECT_TOKEN: 'connect_token' })

    const ok = await checkRef(ctx, 'me', ref)
    assert.equal(ok.ok, true)
    assert.ok(!JSON.stringify(ok).includes(VALUE))
    const bad = await checkRef(ctx, 'me', 'op://Private/missing/x')
    assert.equal(bad.ok, false)
    assert.match(bad.error!, /isn't an item/)
    assert.equal((await checkRef(ctx, 'nope', ref)).ok, false)
    assert.equal((await checkRef(ctx, 'me', 'https://x')).ok, false)

    let cleared = ''
    onProviderRemoved((_c, p) => { cleared = p })
    removeProvider(ctx, list.find((p) => p.name === 'svc')!.id)
    assert.equal(cleared, 'svc')
    assert.equal(listProviders(ctx).length, 2)
  } finally { deps.op = orig; cleanup() }
})

test('secret reference text round-trips and rejects look-alikes', () => {
  const t = secretRefText('me', 'op://v/i/f')
  assert.deepEqual(parseSecretRef(t), { provider: 'me', ref: 'op://v/i/f' })
  for (const bad of ['{{secret:me:https://x}}', '{{vault:me}}', 'prefix ' + t, '{{secret:Me:op://v/i/f}}']) assert.equal(parseSecretRef(bad), undefined)
})
