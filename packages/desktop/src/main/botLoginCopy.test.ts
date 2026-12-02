import assert from 'node:assert/strict'
import { test } from 'node:test'
import { candidatesOf, checkRequest, payloadFor, wipe } from './botLoginCopyLogic'

const jar = [
  { name: 'sid', value: 'secret-session-value-0001', domain: '.github.com', path: '/', secure: true, httpOnly: true, sameSite: 'lax', expirationDate: Date.now() / 1000 + 1000 },
  { name: 'x', value: 'v2', domain: 'gist.github.com', path: '/', secure: true },
  { name: 'evil', value: 'nope-nope-nope-nope-nope', domain: 'evil-github.com', path: '/' },
  { name: 'old', value: 'expired-value-expired-value', domain: 'github.com', path: '/', expirationDate: 5 },
  { name: 'b', value: 'bank-session-value-0002', domain: 'chase.com', path: '/', secure: true },
]
const logins = [
  { origin: 'https://github.com', username: 'alice', password: 'hunter2-hunter2' },
  { origin: 'https://gist.github.com', username: 'alice2', password: 'second-pass-1234' },
  { origin: 'https://evil-github.com', username: 'alice', password: 'not-for-github' },
  { origin: 'chrome://settings', username: 'x', password: 'ignored-password-1' },
]

test('candidates: registrable sites with counts and a sensitive flag, never a value', () => {
  const c = candidatesOf(jar, logins)
  assert.deepEqual(c.find((x) => x.site === 'github.com'), { site: 'github.com', cookies: 3, passwords: 2, sensitive: false })
  assert.equal(c.find((x) => x.site === 'chase.com')!.sensitive, true)
  assert.deepEqual(c.map((x) => x.site), [...c.map((x) => x.site)].sort())
  const text = JSON.stringify(c)
  for (const v of ['secret-session-value-0001', 'hunter2-hunter2', 'bank-session-value-0002']) assert.ok(!text.includes(v))
})

test('request: a sensitive site needs its typed name; shapes are checked; nothing is pre-chosen', () => {
  assert.equal(checkRequest(null).ok, false)
  assert.equal(checkRequest({ agentIds: [], sites: ['github.com'] }).ok, false)
  assert.equal(checkRequest({ agentIds: ['../x'], sites: ['github.com'] }).ok, false)
  assert.equal(checkRequest({ agentIds: 'all', sites: [] }).ok, false)
  assert.equal(checkRequest({ agentIds: 'all', sites: ['co.uk'] }).ok, false, 'a public suffix is no site')
  assert.equal(checkRequest({ agentIds: 'all', sites: ['not a host'] }).ok, false)
  const refused = checkRequest({ agentIds: 'all', sites: ['github.com', 'chase.com'], confirmed: [] })
  assert.equal(refused.ok, false)
  assert.match((refused as { error: string }).error, /chase\.com/)
  assert.equal(checkRequest({ agentIds: 'all', sites: ['chase.com'], confirmed: ['chase.com'] }).ok, true)
  const ok = checkRequest({ agentIds: ['bot-1'], sites: ['github.com', 'github.com'], passwords: 'yes' })
  assert.deepEqual(ok.ok && ok.req, { agentIds: ['bot-1'], sites: ['github.com'], passwords: false, confirmed: [] }, 'passwords only when it is exactly true; sites de-duplicated')
})

test('payload: only the picked site and its subdomains, only live cookies, passwords only when asked and only on that site', () => {
  const req = { agentIds: 'all' as const, sites: ['github.com'], passwords: false, confirmed: [] }
  const a = payloadFor(req, jar, logins)
  assert.deepEqual(a.map((p) => p.site), ['github.com'])
  assert.deepEqual(a[0]!.cookies.map((c) => c.name).sort(), ['sid', 'x'], 'not evil-github.com, not the expired one, not chase')
  assert.deepEqual(a[0]!.passwords, [], 'no passwords unless asked')
  const b = payloadFor({ ...req, passwords: true }, jar, logins)
  assert.deepEqual(b[0]!.passwords.map((p) => [p.origin, p.username]).sort(), [['https://gist.github.com', 'alice2'], ['https://github.com', 'alice']], 'evil-github.com and chrome:// are not github.com')
  assert.deepEqual(payloadFor({ ...req, sites: ['example.org'] }, jar, logins), [], 'a site with nothing is dropped')
  wipe(b)
  assert.ok(b.every((p) => p.cookies.every((c) => c.value === '') && p.passwords.every((w) => w.password === '')))
})
