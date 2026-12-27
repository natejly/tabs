import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChromeGrant, ChromeLogin, ChromeOrigin } from '@boathouse/protocol'
import { consumeRenew, groupByBot, loginLine, loginStatus, needsRenew, requestRenew, signinNeedsName, sourceLabel, expiryText, confirmForget, confirmRevoke, grantLine, importLabel, KEYCHAIN, listed, offered, ONLY_COOKIES, previewOf, profileLabel, reimportSites, resultLines, siteLabel, totalCookies, unlistedBots, WARNING } from '../renderer/src/plugins/chromeimport/lib'

const NOW = 1_800_000_000_000
const O: ChromeOrigin[] = [
  { site: 'github.com', cookies: 14, lastUsed: NOW - 2 * 86_400_000, hosts: ['github.com', 'api.github.com'] },
  { site: 'notion.so', cookies: 1, lastUsed: 0, hosts: ['notion.so'] },
  { site: 'mail.example.org', cookies: 3, lastUsed: NOW - 60_000 * 10, hosts: ['mail.example.org'] },
]
const G = (over: Partial<ChromeGrant> = {}): ChromeGrant => ({ id: 'g', agentId: 'a', site: 'github.com', importedAt: NOW - 3 * 60_000, cookieCount: 14, status: 'active', machine: 'Mac', ...over })

test('site rows read "site · N cookies · used when", singular for one, no "used" when unknown', () => {
  assert.match(siteLabel(O[0]!, NOW), /^github\.com · 14 cookies · used /)
  assert.equal(siteLabel(O[1]!, NOW), 'notion.so · 1 cookie')
})

test('the picker offers only sites not chosen yet, and each label maps back to its site', () => {
  const all = offered(O, [], NOW)
  assert.equal(all.labels.length, 3)
  assert.equal(all.siteOf.get(siteLabel(O[0]!, NOW)), 'github.com')
  const rest = offered(O, ['github.com'], NOW)
  assert.deepEqual([...rest.siteOf.values()], ['notion.so', 'mail.example.org'])
})

test('the preview is exactly the chosen sites with counts and hosts; a site Chrome no longer lists is dropped; granted sites are marked', () => {
  const rows = previewOf(O, ['notion.so', 'github.com', 'gone.com'], ['github.com'])
  assert.deepEqual(rows.map((r) => [r.site, r.cookies, r.imported]), [['notion.so', 1, false], ['github.com', 14, true]])
  assert.deepEqual(rows[1]!.hosts, ['github.com', 'api.github.com'])
  assert.equal(totalCookies(rows), 15)
})

test('import button copy: count, singular, and the wait for macOS', () => {
  assert.equal(importLabel(3, false), 'Import 3 sites')
  assert.equal(importLabel(1, false), 'Import 1 site')
  assert.equal(importLabel(3, true), 'Waiting for macOS permission…')
})

test('grants: active shows age and count; revoking and missing say what will happen', () => {
  assert.equal(grantLine(G(), NOW), 'imported 3m ago · 14 cookies')
  assert.equal(grantLine(G({ status: 'revoking' }), NOW), "Will be removed when the Bot's computer starts")
  assert.match(grantLine(G({ status: 'missing' }), NOW), /Not in the Bot's browser any more/)
})

test('result lines name what was copied and what could not be read', () => {
  assert.deepEqual(resultLines({ imported: { 'github.com': 3 }, skipped: { 'github.com': 2, 'x.com': 0 }, asking: true }), ['github.com: 3 cookies copied', 'github.com: 2 could not be read and was left out'])
})

test('re-import refreshes every site that is not already being removed', () => {
  assert.deepEqual(reimportSites([{ site: 'a.com', status: 'active' }, { site: 'b.com', status: 'missing' }, { site: 'c.com', status: 'revoking' }]), ['a.com', 'b.com'])
})

test('fixed copy keeps its points: acts as you, can do anything, choose carefully, Keychain prompt explained, revoke removes, cookies only', () => {
  assert.match(WARNING, /treat the Bot as you/)
  assert.match(WARNING, /read mail, post, buy and change settings/)
  assert.match(WARNING, /Only choose sites you would let it use/)
  assert.match(KEYCHAIN, /Chrome Safe Storage/)
  assert.match(KEYCHAIN, /Allow/)
  assert.match(ONLY_COOKIES, /no passwords/)
  assert.match(ONLY_COOKIES, /Revoke removes/)
  assert.equal(confirmRevoke('github.com'), "Remove github.com logins from the Bot's computer?")
  assert.match(confirmForget(2), /all 2 imported logins/)
  assert.equal(profileLabel({ dir: 'Profile 1', name: 'Work' }), 'Work (Profile 1)')
  assert.equal(profileLabel({ dir: 'Default', name: 'Default' }), 'Default')
})

test('expiry reads days, hours or minutes; an expired grant says so and keeps its Renew state', () => {
  assert.equal(expiryText(NOW + 6.5 * 86_400_000, NOW), 'Expires in 6 days')
  assert.equal(expiryText(NOW + 86_400_000, NOW), 'Expires in 1 day')
  assert.equal(expiryText(NOW + 3 * 3_600_000, NOW), 'Expires in 3 hours')
  assert.equal(expiryText(NOW + 10_000, NOW), 'Expires in 1 minute')
  assert.equal(expiryText(NOW - 1, NOW), 'Expired')
  assert.equal(grantLine(G({ expiresAt: NOW + 6.5 * 86_400_000 }), NOW), 'imported 3m ago · 14 cookies · Expires in 6 days')
  assert.match(grantLine(G({ status: 'expired' }), NOW), /^Expired · removed/)
})

test('sensitive sites stay out of the picker, are flagged in the preview, and are not bulk re-imported', () => {
  const o: ChromeOrigin[] = [...O, { site: 'chase.com', cookies: 4, lastUsed: 0, hosts: ['chase.com'] }]
  assert.ok(![...offered(o, [], NOW).siteOf.values()].includes('chase.com'))
  assert.deepEqual(previewOf(o, ['chase.com', 'notion.so'], []).map((r) => [r.site, r.sensitive]), [['chase.com', true], ['notion.so', false]])
  assert.deepEqual(reimportSites([{ site: 'chase.com', status: 'expired' }, { site: 'a.com', status: 'expired' }]), ['a.com'])
})

const L = (over: Partial<ChromeLogin> = {}): ChromeLogin => ({ id: 'l', agentId: 'a', agentName: 'Ada', site: 'github.com', source: 'chrome', status: 'active', importedAt: NOW, expiresAt: NOW + 6.5 * 86_400_000, cookieCount: 3, ...over })

test('Logins rows: source label, then Expires in N days / Expired / Signed out; only expired and signed-out rows get Renew', () => {
  assert.equal(loginLine(L(), NOW), 'From your Mac · Expires in 6 days')
  assert.equal(loginLine(L({ source: 'box-signin' }), NOW), "Signed in on the Bot's computer · Expires in 6 days")
  assert.equal(loginStatus(L({ status: 'expired' }), NOW), 'Expired')
  assert.equal(loginStatus(L({ status: 'missing' }), NOW), 'Signed out')
  assert.equal(loginStatus(L({ expiresAt: undefined }), NOW), 'No expiry')
  assert.deepEqual(['active', 'expired', 'missing', 'revoking'].map((status) => needsRenew({ status } as never)), [false, true, true, false])
  assert.equal(sourceLabel(undefined), 'From your Mac')
})

test('Logins are grouped by Bot (A-Z), sites A-Z within', () => {
  const g = groupByBot([L({ id: '1', agentId: 'b', agentName: 'Bo', site: 'z.com' }), L({ id: '2' }), L({ id: '3', site: 'a.com' }), L({ id: '4', agentId: 'b', agentName: 'Bo', site: 'm.com' })])
  assert.deepEqual(g.map((x) => [x.agentName, x.rows.map((r) => r.site)]), [['Ada', ['a.com', 'github.com']], ['Bo', ['m.com', 'z.com']]])
})

test('sign-in on the Bot\'s computer: a grant made that way reads as such, a sensitive site needs its name typed, Renew is handed to that Bot once', () => {
  assert.match(grantLine(G({ source: 'box-signin' }), NOW), /^Signed in on the Bot's computer 3m ago · 14 cookies/)
  assert.equal(grantLine(G(), NOW), 'imported 3m ago · 14 cookies')
  assert.equal(signinNeedsName('chase.com'), true)
  assert.equal(signinNeedsName('github.com'), false)
  requestRenew('a', 'github.com')
  assert.equal(consumeRenew('other'), null)
  assert.equal(consumeRenew('a'), 'github.com')
  assert.equal(consumeRenew('a'), null)
})

test('Settings > Browser: a login a Bot can use now has a row; the Bots with any other are named, for "Sign out everywhere"', () => {
  const L = (agentName: string, source: ChromeLogin['source'], status: ChromeLogin['status']): ChromeLogin => ({ id: `${agentName}-${source}-${status}`, agentId: agentName, agentName, site: 'github.com', source, status, importedAt: NOW, cookieCount: 1 })
  const rows = [L('Ada', 'web-tab', 'active'), L('Ada', 'chrome', 'active'), L('Cy', 'chrome', 'missing'), L('Bo', 'box-signin', 'active'), L('Bo', 'web-tab', 'expired'), L('Dee', 'chrome', 'revoking'), L('Eve', 'copied', 'missing')]
  assert.deepEqual(rows.filter(listed).map((r) => r.id), ['Ada-web-tab-active', 'Ada-chrome-active'])
  assert.deepEqual(unlistedBots(rows), ['Bo', 'Cy'], 'not one that is being removed, nor a copied one, which has a row of its own')
  assert.deepEqual(unlistedBots([]), [])
})
