import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HIDDEN } from '@boathouse/protocol/redact'
import { HOME_SECRET_DIRS as THEIRS_DIRS, SECRET as THEIR_SECRET } from '../claude-code/secretpaths.js'
import { isSecretPath as theirIsSecretPath } from '../claude-code/routes.git.js'
import { HOME_SECRET_DIRS, isSecretPath, matchesGlobs, parseGlobs, runFilters, SECRET, DEFAULT_NEVER_IN } from './filters.js'
import { body, rig } from './test/fakeComplete.js'

const KEY = 'sk-ant-api03-' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'

test('parity: the copied secret rules equal the coding plugin ones', () => {
  assert.equal(SECRET.source, THEIR_SECRET.source)
  assert.deepEqual(HOME_SECRET_DIRS, [...THEIRS_DIRS])
  const table: [string, boolean][] = [
    ['.env', true], ['.env.local', true], ['.env.example', false], ['app/.env.production', true], ['a/b/c.pem', true], ['key.p12', true], ['x/id_rsa', true], ['x/id_ed25519', true],
    ['.npmrc', true], ['.netrc', true], ['credentials.json', true], ['config/credentials', true], ['.ssh/config', true], ['home/.aws/credentials', true], ['.gnupg/pubring.kbx', true],
    ['.kube/config', true], ['server.json', true], ['service-account-prod.json', true], ['secrets.yml', true], ['secrets.yaml', true], ['cert.pem.bak', true], ['.git/config', true],
    ['.envrc', true], ['terraform.tfvars', true], ['.dev.vars', true], ['.config/gh/hosts.yml', true],
    ['src/index.ts', false], ['README.md', false], ['docs/env.md', false], ['package.json', false], ['src/keyboard.ts', false], ['a/b/environment.ts', false], ['notes/secret-santa.txt', false],
    ['src/components/Button.tsx', false], ['public/robots.txt', false], ['Makefile', false], ['lib/credentials-helper.ts', false], ['test/fixtures/sample.json', false], ['src/server.ts', false], ['.gitignore', false],
  ]
  assert.ok(table.length >= 40)
  for (const [p, secret] of table) {
    assert.equal(theirIsSecretPath(p), secret, `their ${p}`)
    assert.equal(isSecretPath(p), secret, `ours ${p}`)
  }
  // ours is a superset: the home folder list also counts, which the coding plugin checks elsewhere
  assert.equal(isSecretPath('Library/Application Support/Google/x'), true)
  assert.equal(isSecretPath('/Users/me/.cursor/mcp.json'), true)
  assert.equal(isSecretPath('/home/me/.grok/auth.json'), true)
})

test('a file inside a .env folder is secret', () => {
  for (const p of ['.env/config', 'app/.env/prod.txt', '/work/.env/a/b.ts', '.ENV/x']) assert.equal(isSecretPath(p), true, p)
  assert.equal(isSecretPath('docs/env/readme.md'), false)
})

test('a trailing space on a name does not hide a secret', () => {
  for (const p of ['.env ', 'app/.env.local ', 'a/id_rsa  ', 'a/.ssh /config', '.env\t', 'k.pem ']) assert.equal(isSecretPath(p), true, JSON.stringify(p))
})

test('NUL and zero-width characters in a name do not hide a secret; NFC is applied', () => {
  for (const p of ['.env\u0000', '.e​nv', 'a/.env‍.local', '﻿.env', 'id_⁠rsa', 'cert​.pem']) assert.equal(isSecretPath(p), true, JSON.stringify(p))
  assert.equal(isSecretPath('src/café.ts'), false)
  assert.equal(isSecretPath('src/café.ts'), false)
})

test('owner globs: * and ?,base name or whole path, case-insensitive, junk lines ignored, at most 100', () => {
  const g = parseGlobs(DEFAULT_NEVER_IN)
  for (const p of ['.env', '.env.local', 'a/b/server.PEM', 'x/id_rsa.pub', 'my-credentials.txt', 'secrets.json']) assert.equal(matchesGlobs(p, g), true, p)
  for (const p of ['src/app.ts', 'environment.ts', 'notes.md']) assert.equal(matchesGlobs(p, g), false, p)
  assert.equal(matchesGlobs('a/b/c.txt', parseGlobs('a/*/c.txt')), true)
  assert.equal(matchesGlobs('a.t', parseGlobs('a.?')), true)
  assert.equal(matchesGlobs('anything', parseGlobs('\n  \n')), false)
  assert.equal(parseGlobs(Array.from({ length: 150 }, (_, i) => `f${i}`).join('\n')).length, 100)
  assert.equal(matchesGlobs('f120', parseGlobs(Array.from({ length: 150 }, (_, i) => `f${i}`).join('\n'))), false)
})

test('each filter answers 204 and the provider is never called', async () => {
  const r = rig()
  try {
    r.ctx.vault = { scrubAll: (x: string) => x.replace('VAULTVALUE', '[v]') } as never
    const cases: [string, Record<string, unknown>][] = [
      ['secret path', { path: '/work/.env' }],
      ['owner glob', { path: '/work/notes.pem' }],
      ['secret near the caret', { prefix: `const k = "${KEY}` }],
      ['vault secret near the caret', { prefix: 'token is VAULTVALUE' }],
    ]
    r.set({ neverIn: '*.pem' })
    for (const [name, b] of cases) assert.equal((await r.post('/api/complete', body(b))).status, 204, name)
    assert.equal(r.fake.n, 0)
  } finally { r.cleanup() }
})

test('a secret older than 120 characters is replaced by the marker; the call goes through', async () => {
  const r = rig()
  try {
    const prefix = `const k = "${KEY}"\n` + 'x'.repeat(150) + '\nfoo('
    const res = await r.post('/api/complete', body({ prefix }))
    assert.equal(res.status, 200)
    assert.equal(r.fake.n, 1)
    const sent = r.fake.seen[0]!.prompt
    assert.ok(!sent.includes(KEY))
    assert.ok(sent.includes(HIDDEN))
  } finally { r.cleanup() }
})

test('a vault scrub of older text reaches the prompt; the suffix is scrubbed too', async () => {
  const r = rig()
  try {
    r.ctx.vault = { scrubAll: (x: string) => x.split('VAULTVALUE').join('[v]') } as never
    const res = await r.post('/api/complete', body({ prefix: 'a VAULTVALUE\n' + 'y'.repeat(200) + '\nfoo(', suffix: ')\nVAULTVALUE' }))
    assert.equal(res.status, 200)
    assert.ok(!r.fake.seen[0]!.prompt.includes('VAULTVALUE'))
    assert.ok(!(r.fake.seen[0]!.suffix ?? '').includes('VAULTVALUE'))
  } finally { r.cleanup() }
})

test('a saved value that the pattern pass would cut in two is hidden whole', () => {
  const saved = 'long-first-part"rd-tail'
  const ctx = { vault: { scrubAll: (x: string) => x.split(saved).join(HIDDEN) } } as never
  const text = `password=${saved}\n${'y'.repeat(200)}\n`
  const out = runFilters(ctx, { prefix: text, suffix: text, neverIn: '' })
  assert.equal(out.drop, undefined)
  for (const part of [out.prefix, out.suffix]) assert.ok(!part.includes('rd-tail'), part.slice(0, 80))
})

test('order: the path checks come first and nothing in the body can switch a filter off', () => {
  const calls: string[] = []
  const ctx = { vault: { scrubAll: (x: string) => { calls.push('vault'); return x } } } as never
  const hit = runFilters(ctx, { prefix: `"${KEY}`, suffix: '', path: '.env', neverIn: '' })
  assert.equal(hit.drop, 'secret-path')
  assert.deepEqual(calls, []) // the vault is not reached
  assert.equal(runFilters(ctx, { prefix: `"${KEY}`, suffix: '', path: 'a.txt', neverIn: 'a.txt' }).drop, 'owner-glob')
  assert.equal(runFilters(ctx, { prefix: `"${KEY}`, suffix: '', path: 'a.txt', neverIn: '' }).drop, 'secret-text')
  assert.deepEqual(calls, [])
  assert.equal(runFilters(ctx, { prefix: 'ok', suffix: '', neverIn: '' }).drop, undefined) // an unsaved scratch has no path and is allowed
  assert.deepEqual(calls, ['vault', 'vault', 'vault'])
})
