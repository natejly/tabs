import assert from 'node:assert/strict'
import { test } from 'node:test'
import { genuiLink, isWidgetUrl } from '../index.js'

test('genuiLink: https only, to public hosts, shown as punycode', () => {
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>', 'file:///etc/passwd', 'http://example.com/', 'mailto:a@b.c', 'ftp://example.com/', 'x-apple.systempreferences:com.apple.preference.security', 'vscode://file/etc/passwd',
    'https://u:p@example.com/', 'https://u@example.com/', 'https://example.com@evil.com/', 'https:///', 'https://localhost/', 'https://127.0.0.1/', 'https://[::1]/', 'https://10.0.0.1/', 'https://2130706433/', 'https://intranet/', 'https://x.local/', 'https://a.internal/',
    'https://exa mple.com/', 'https://example.com/\n', ' https://example.com', 'not a url', '', 5, null, undefined, {}, `https://example.com/${'a'.repeat(2048)}`]) {
    assert.equal(genuiLink(bad), null, String(bad))
  }
  assert.deepEqual(genuiLink('https://www.Kayak.com:8443/flights?a=1'), { href: 'https://www.kayak.com:8443/flights?a=1', host: 'www.kayak.com:8443' })
  // look-alikes show as punycode, never as the glyphs
  assert.equal(genuiLink('https://аррӏе.com/')!.host, 'xn--80ak6aa92e.com')
  assert.match(genuiLink('https://münchen.example/')!.host, /^xn--/)
})

test('isWidgetUrl stays Google-only (genuiLink is a separate policy)', () => {
  assert.equal(isWidgetUrl('https://example.com/'), false)
  assert.equal(isWidgetUrl('https://mail.google.com/mail/u/0/'), true)
  assert.equal(genuiLink('https://example.com/')?.host, 'example.com')
})
