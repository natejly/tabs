import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { autofillPlan, exactLogins } from './autofillLogic'
import { CLEAR_FILLED_SCRIPT, FOCUS_PROBE_SCRIPT, fillScript, siteHost } from './chromeOwnerLogic'
import { handedOver } from './autofill'
import { isGuestHanded, onGuestHanded, setGuestHanded } from './handedGuests'

const L = (origin: string, username: string) => ({ id: `${origin}|${username}`, origin, username, password: 'pw-' + username })

test('exact origin only: scheme, host and port must all match; subdomains and the registrable domain do not', () => {
  const logins = [L('https://example.com', 'a'), L('https://www.example.com', 'b'), L('http://example.com', 'c'), L('https://example.com:8443', 'd')]
  assert.deepEqual(exactLogins(logins, 'https://example.com/login?next=/').map((l) => l.username), ['a'])
  assert.deepEqual(exactLogins(logins, 'https://www.example.com/').map((l) => l.username), ['b'])
  assert.deepEqual(exactLogins(logins, 'https://example.com:8443/x').map((l) => l.username), ['d'])
  assert.deepEqual(exactLogins(logins, 'https://sub.example.com/'), [])
  assert.deepEqual(exactLogins(logins, 'https://example.com.evil.net/'), [])
  assert.deepEqual(exactLogins(logins, 'https://evil-example.com/'), [])
})

test('never fills http when the login was saved for https, nor https for http (outside this Mac)', () => {
  assert.deepEqual(exactLogins([L('https://example.com', 'a')], 'http://example.com/'), [])
  assert.deepEqual(exactLogins([L('http://example.com', 'a')], 'http://example.com/'), []) // plain http beyond this Mac is never a fill target
  assert.deepEqual(exactLogins([L('https://example.com', 'a')], 'https://u:p@example.com/'), [])
  assert.equal(exactLogins([L('http://127.0.0.1:5000', 'a')], 'http://127.0.0.1:5000/login').length, 1)
  assert.equal(exactLogins([L('http://127.0.0.1:5000', 'a')], 'http://127.0.0.1:5001/login').length, 0)
  assert.equal(siteHost('about:blank'), null)
})

test('plan: one account fills, several pick, none or off does nothing', () => {
  const one = [L('https://example.com', 'a')]
  assert.equal(autofillPlan(one, 'https://example.com/', true).mode, 'auto')
  assert.equal(autofillPlan([...one, L('https://example.com', 'b')], 'https://example.com/', true).mode, 'picker')
  assert.equal(autofillPlan(one, 'https://example.com/', false).mode, 'none', 'the Settings toggle turns it all off')
  assert.equal(autofillPlan(one, 'https://other.com/', true).mode, 'none')
  assert.equal(autofillPlan(one, 'tabspage://x/y', true).mode, 'none')
})

test('sensitive sites (banks, payments, password managers, identity providers) never fill on their own, but the picker is offered', () => {
  for (const h of ['chase.com', 'www.paypal.com', 'login.microsoftonline.com', 'my.1password.com', 'bank.localhost'])
    assert.equal(autofillPlan([L(`https://${h}`, 'a')], `https://${h}/`, true).mode, 'picker', h)
  assert.equal(autofillPlan([L('http://bank.localhost:3000', 'a')], 'http://bank.localhost:3000/', true).mode, 'picker')
})

test('fill script: auto mode needs a password field, skips hidden, tiny and transparent fields, and never overwrites typed text', () => {
  const code = fillScript('u', 'p', true)
  assert.match(code, /AUTO = true/)
  assert.doesNotThrow(() => new Function(code))
  for (const needle of ['opacity', 'visibility', 'width >= 8', 'display', 'scrollX']) assert.ok(code.includes(needle), `hidden-field check: ${needle}`)
  assert.match(fillScript('u', 'p'), /AUTO = false/)
  assert.doesNotThrow(() => new Function(CLEAR_FILLED_SCRIPT)); assert.doesNotThrow(() => new Function(FOCUS_PROBE_SCRIPT))
})

test('the probe and the clear script return numbers only, never a field value', () => {
  assert.ok(!/\.value\b/.test(FOCUS_PROBE_SCRIPT))
  assert.ok(!/return[^\n]*\.value/.test(CLEAR_FILLED_SCRIPT))
})

test('Bot isolation: a handed tab is not an autofill guest, and handing a page over clears what autofill filled before a Bot reads it', async () => {
  // owner tab 7 handed to a Bot: main's guest() refuses it (isGuestHanded), so no plan, no fill, no picker
  const seen: string[] = []
  onGuestHanded((id, on) => seen.push(`${id}:${on}`))
  setGuestHanded(7, true)
  assert.ok(isGuestHanded(7)); assert.deepEqual(seen, ['7:true'])
  setGuestHanded(7, false)
  // handedOver runs the clear script in the page, and only that
  const ran: string[] = []
  const wc = { isDestroyed: () => false, id: 7 } as never
  await handedOver(wc, { run: async (_w, code) => { ran.push(code) } })
  assert.deepEqual(ran, [CLEAR_FILLED_SCRIPT])
  await handedOver(undefined, { run: async () => { throw new Error('no page') } })
})

test('static: autofill is wired to owner pages only, never logs, and nothing else reads a password', () => {
  const dir = import.meta.dirname
  const owner = readFileSync(join(dir, 'chromeOwner.ts'), 'utf8')
  assert.match(owner, /guest: \(id\) => guest\(id\)/, 'autofill pages go through guest(): owner session, not handed')
  assert.match(owner, /onGuestHanded\(/)
  const af = readFileSync(join(dir, 'autofill.ts'), 'utf8')
  assert.ok(!/\.password\b|console\./.test(af), 'autofill.ts holds no password and logs nothing')
  assert.ok(!/fetch\(|server/i.test(af))
  // the renderer-facing event carries site and username only
  assert.match(af, /accounts\.map\(loginInfo\)/)
  const rend = readFileSync(join(dir, '../renderer/src/components/WebTab.tsx'), 'utf8')
  assert.ok(!/\.password\b/.test(rend))
})
