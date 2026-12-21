import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectSecrets, typedKeys, uniqueName } from '../renderer/src/lib/secretPaste'

test('keys are found bare or as NAME=value; prose and VITE_ vars are left alone', () => {
  const a = 'sk-ant-api03-' + 'a'.repeat(30), g = 'ghp_' + 'b'.repeat(36)
  assert.deepEqual(detectSecrets(`${a}\nMY_TOKEN=${g}\n`), [{ value: a, name: 'anthropic_key' }, { value: g, name: 'my_token' }])
  assert.deepEqual(detectSecrets('please use ' + a), [])
  assert.deepEqual(detectSecrets(`VITE_KEY=${a}`), [])
  assert.deepEqual(detectSecrets('hello'), [])
  assert.equal(uniqueName('x', new Set(['x', 'x_2'])), 'x_3')
})

test('typed keys are found inside prose', () => {
  const a = 'sk-ant-api03-' + 'a'.repeat(30)
  assert.deepEqual(typedKeys(`use "${a}", thanks`), [a])
  assert.deepEqual(typedKeys('no key here'), [])
})

test('looksPastedKey: one key-shaped value arriving in one step is a paste; typing and plain text are not', async () => {
  const { looksPastedKey } = await import('../renderer/src/lib/secretPaste')
  assert.equal(looksPastedKey('', 'ghp_' + 'a'.repeat(36)), true)
  assert.equal(looksPastedKey('ghp_' + 'a'.repeat(35), 'ghp_' + 'a'.repeat(36)), false)
  assert.equal(looksPastedKey('', 'just a long ordinary sentence here'), false)
  assert.equal(looksPastedKey('', 'ghp_' + 'a'.repeat(36) + '\nsk-' + 'b'.repeat(30)), false)
})

test('current provider keys, NAME=value secrets and random tokens are found (sec-8-09)', () => {
  const r = (n: number, a = 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ') => a.repeat(Math.ceil(n / a.length)).slice(0, n)
  const keys = ['sk_live_' + r(24), 'rk_test_' + r(24), 'npm_' + r(36), 'glpat-' + r(20), 'hf_' + r(34), 'ya29.' + r(40), 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r', 'xai-' + r(50), 'whsec_' + r(32)]
  for (const k of keys) { assert.equal(detectSecrets(k).length, 1, k); assert.deepEqual(typedKeys(`use ${k} now`), [k]) }
  assert.equal(detectSecrets('STRIPE_SECRET_KEY=sk_live_' + r(24))[0]!.name, 'stripe_secret_key')
  assert.equal(detectSecrets('DB_PASSWORD=hunter2hunter')[0]!.name, 'db_password')
  assert.equal(detectSecrets('export SESSION_SECRET="s3cr3tvalue"')[0]!.name, 'session_secret')
  assert.equal(detectSecrets('X=1\nAPI_TOKEN=abcDEF123ghi456')[0], undefined) // one non-secret line makes the whole paste plain text
  assert.equal(detectSecrets('Zk9fQ2x1B7mT4pVw8RyN3sLd6HaJ0eUq')[0]?.name, 'api_key') // random, no prefix
  assert.equal(detectSecrets('rаndom'.repeat(1)).length, 0)
})

test('ordinary text, hashes, ids, paths and placeholders are not secrets', () => {
  const plain = [
    'a94a8fe5ccb19ba61c4c0873d391e987982fbbd3', // git sha
    '550e8400-e29b-41d4-a716-446655440000', // uuid
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', // sha256 hex
    'getUserProfileFromDatabaseByIdentifier', 'packages/server/src/plugins/claude-code/secrettool.ts', 'https://example.com/a/very/long/path/to/some/resource/123',
    'sk_live_', 'npm_install', 'hf_', 'SortKeyDescending', 'The quick brown fox jumps over the lazy dog',
    'API_KEY=your_api_key_here', 'API_KEY={{vault:openai_key}}', 'API_KEY=$OPENAI_API_KEY', 'API_TOKEN=<token>', 'PASSWORD=changeme', 'SORT_KEY=name', 'NODE_ENV=production', 'MAX_TOKENS=4096', 'TOKEN_COUNT=123456789',
  ]
  for (const t of plain) { assert.deepEqual(detectSecrets(t), [], t); assert.deepEqual(typedKeys(t), [], t) }
})
