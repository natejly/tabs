import assert from 'node:assert/strict'
import { test } from 'node:test'
import { googleSignIn, isGooglePage } from '../shared/googleSignin'
import { forSite } from '../main/chromeOwnerLogic'

test('Google sign-in pages are detected; the rejected page is told apart', () => {
  const rej = googleSignIn('https://accounts.google.com/v3/signin/rejected?continue=https%3A%2F%2Fmail.google.com%2Fmail%2F&flowName=GlifWebSignIn')!
  assert.equal(rej.rejected, true)
  assert.equal(rej.next, 'https://mail.google.com/mail/')
  assert.equal(rej.chromeUrl, 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmail.google.com%2Fmail%2F')
  const ident = googleSignIn('https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fdrive.google.com%2F&flowName=GlifWebSignIn')!
  assert.equal(ident.rejected, false)
  assert.equal(ident.chromeUrl, 'https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fdrive.google.com%2F&flowName=GlifWebSignIn') // the same sign-in URL, continue= intact
  assert.equal(googleSignIn('https://accounts.google.com/signin/v2/identifier')!.next, 'https://myaccount.google.com/')
  assert.equal(googleSignIn('https://accounts.google.com/ServiceLogin?service=mail')!.rejected, false)
  assert.equal(googleSignIn('https://accounts.google.com/o/oauth2/v2/auth?client_id=x')!.rejected, false)
  assert.equal(googleSignIn('https://accounts.google.com/signin/v2/deniedsigninrejected')!.rejected, true)
})

test('nothing else is a Google sign-in page; a non-web continue= is dropped', () => {
  for (const u of ['https://accounts.google.com/', 'https://accounts.google.com/Logout', 'https://www.google.com/v3/signin/rejected', 'https://accounts.google.com.evil.test/v3/signin/rejected', 'http://accounts.google.com/v3/signin/rejected', 'https://evil.test/v3/signin/rejected', 'http://192.168.1.2/v3/signin/rejected', 'not a url', 'javascript:alert(1)'])
    assert.equal(googleSignIn(u), null, u)
  assert.equal(googleSignIn('https://accounts.google.com/v3/signin/rejected?continue=javascript%3Aalert(1)')!.next, 'https://myaccount.google.com/')
  assert.equal(googleSignIn('http://127.0.0.1:5/v3/signin/rejected')!.rejected, true) // the e2e stand-in
})

test('the import keeps Google sign-in cookies from the whole google.com family and nothing else', () => {
  const ck = (host: string) => ({ host, name: 'SID', value: '', path: '/', expires: 1, secure: true, httpOnly: true, sameSite: 'lax' }) as never
  const r = forSite('https://accounts.google.com/v3/signin/rejected', [ck('.google.com'), ck('accounts.google.com'), ck('mail.google.com'), ck('.youtube.com'), ck('.evilgoogle.com')], [])
  assert.deepEqual(r.cookies.map((c) => c.host), ['.google.com', 'accounts.google.com', 'mail.google.com']) // youtube.com is a different registrable domain: not brought
})

test('isGooglePage: google.com pages that are not sign-in pages', () => {
  assert.equal(isGooglePage('https://mail.google.com/mail/u/0/'), true)
  assert.equal(isGooglePage('https://myaccount.google.com/'), true)
  assert.equal(isGooglePage('https://accounts.google.com/v3/signin/identifier'), false)
  assert.equal(isGooglePage('https://evil-google.com/'), false)
  assert.equal(isGooglePage('https://google.com.evil.net/'), false)
  assert.equal(isGooglePage('http://mail.google.com/'), false)
})
