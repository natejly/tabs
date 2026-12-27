import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { redact, redactDeep, redactSecrets, rememberSecret } from './redact.js'

const H = '[secret hidden]'
const fixtures: [string, string][] = JSON.parse(readFileSync(new URL('../../../clients/browser-extension/redact.fixtures.json', import.meta.url), 'utf8'))

test('redact: shared fixtures (also run against the extension copy)', () => {
  for (const [input, expected] of fixtures) assert.equal(redact(input), expected, input)
})

test('redactSecrets: new shapes hidden, task-… and short values left alone', () => {
  for (const s of ['sk-ant-api03-abcdefghijklmnopqrstuvwx', 'sk-proj-abcdefghijklmnopqrstuvwx', 'sk-ant-admin01-abcdefghijklmnopqrstuvwx', 'sk_live_' + 'a'.repeat(20), 'xapp-1-A0123456789-abc', 'xoxe-1234567890-abc', 'npm_' + 'a'.repeat(30)])
    assert.equal(redactSecrets(`x ${s} y`), `x ${H} y`, s)
  for (const s of ['task-abcdefghijklmnopqrstuvwxyz', 'risk-abcdefghijklmnopqrstuvwxyz', 'sk_live_short', 'https://example.com/a?b=c', 'https://example.com:8080/p', 'token count: 12'])
    assert.equal(redactSecrets(s), s, s)
})

test('redactSecrets: URL auth, query params, labelled AWS secret', () => {
  assert.equal(redactSecrets('https://u:p4ss@h.io/x'), `https://${H}@h.io/x`)
  assert.equal(redactSecrets('a?client_secret=abcdefgh&b=1'), `a?client_secret=${H}&b=1`)
  assert.equal(redactSecrets('AWS_SECRET_ACCESS_KEY=' + 'A'.repeat(40)), `AWS_SECRET_ACCESS_KEY=${H}`)
  assert.equal(redactSecrets('?code=123'), '?code=123')
})

test('redactSecrets leaves paths and request ids alone; redact does not', () => {
  const s = '/Users/alice/x req_abcdef12345'
  assert.equal(redactSecrets(s), s)
  assert.equal(redact(s), '~/x [request id hidden]')
  assert.equal(redact('/Users/Shared/x'), '/Users/Shared/x')
  assert.equal(redact('/home/bob/a'), '~/a')
})

test('rememberSecret takes no value that ordinary text is full of', () => {
  for (const v of ['undefined', ' undefined ', '--------', '********', '-=-=-=-=', '          ', '   a      ']) {
    rememberSecret(v)
    assert.equal(redactSecrets(`x ${v} y`), `x ${v} y`, JSON.stringify(v))
  }
  rememberSecret('!@#$%^&*')
  assert.equal(redactSecrets('x !@#$%^&* y'), `x ${H} y`)
})

test('a remembered value that is part of a longer one does not leave the rest of it to read, whichever came first', () => {
  for (const v of ['Winter-2026', 'Winter-2026-longer', 'Spring-2026-longer', 'Spring-2026']) rememberSecret(v)
  for (const v of ['Winter-2026', 'Winter-2026-longer', 'Spring-2026', 'Spring-2026-longer']) assert.equal(redactSecrets(`x ${v} y`), `x ${H} y`, v)
})

test('redact also hides remembered secrets; redactDeep maps nested strings and Errors', () => {
  rememberSecret('known_value_0123456789')
  rememberSecret('short')
  assert.equal(redact('k known_value_0123456789'), `k ${H}`)
  assert.equal(redact('short'), 'short')
  const out = redactDeep({ a: ['/Users/al/x', 1, null], e: new Error('req_abcdef12345') })
  assert.deepEqual(out.a, ['~/x', 1, null])
  assert.equal(out.e.message, '[request id hidden]')
  assert.equal(redactDeep('/home/z/q', (t) => t.toUpperCase()), '/HOME/Z/Q')
})

test('redactSecrets leaves filesystem paths intact and still hides real secrets', () => {
  const uuid = '3f9a8c1e-4b2d-4c7a-9e51-0a1b2c3d4e5c'
  const p = `soffice --convert-to pdf "/Users/x/.boathouse/library/${uuid}/Econ Memo Final Draft.docx"`
  assert.equal(redactSecrets(p), p)
  assert.equal(redactSecrets(`cp /tmp/${'a'.repeat(60)}/x.csv .`), `cp /tmp/${'a'.repeat(60)}/x.csv .`)
  assert.equal(redactSecrets('Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345'), `Authorization: Bearer ${H}`)
  assert.equal(redactSecrets('sk-abcdefghijklmnopqrstuvwxyz0123'), H)
})
