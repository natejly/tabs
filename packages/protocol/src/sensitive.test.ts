import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isSensitiveSite } from './sensitive.js'

test('listed banks, payments, password managers and non-Google identity providers are sensitive; subdomains too', () => {
  for (const s of ['chase.com', 'paypal.com', '1password.com', 'okta.com', 'login.microsoftonline.com', 'appleid.apple.com', 'coinbase.com']) assert.equal(isSensitiveSite(s), true, s)
})
test('google.com and ordinary sites are not sensitive', () => {
  for (const s of ['google.com', 'accounts.google.com', 'github.com', 'notion.so', 'nytimes.com']) assert.equal(isSensitiveSite(s), false, s)
})
test('the name heuristic flags unlisted financial-looking sites', () => {
  for (const s of ['mybank.io', 'creditkarma.com', 'investopedia.com', 'acmebroker.net', 'cryptowallet.app', 'pay.example.com']) assert.equal(isSensitiveSite(s), true, s)
  assert.equal(isSensitiveSite('payments.example.com'), false) // `pay\b` needs the word to end
})
