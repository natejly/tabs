import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hostOf, pageUpload } from '../renderer/src/lib/pageContext'
import { browserTabLabel, browserWho, botBrowserTab, canShareLogin, sharedLabel, forgetWeb, isHanded, lastWebBot, markHanded, setWebUrl, webUrlOf } from '../renderer/src/lib/webTab'

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } }

test('tab address survives in the store and is forgotten on close', () => {
  const st = mem()
  setWebUrl('a1', 'https://example.com/x', st)
  assert.equal(webUrlOf('a1', st), 'https://example.com/x')
  forgetWeb('a1', st)
  assert.equal(webUrlOf('a1', st), '')
})
test('handed marks drive Take back; the last Bot is kept only while it exists', () => {
  const st = mem()
  const a = botBrowserTab('a', 'https://a.com/')
  const b = botBrowserTab('b', 'https://a.com/')
  assert.notEqual(a.id, b.id, 'two Bots can each receive the same address')
  markHanded(a.id!, true, st)
  assert.equal(isHanded(a.id!, st), true)
  assert.equal(isHanded(b.id!, st), false)
  markHanded(a.id!, false, st)
  assert.equal(isHanded(a.id!, st), false)
  assert.equal(lastWebBot(['x', 'y'], 'x', st), 'x')
  assert.deepEqual(b, { id: 'browser:b:https://a.com/', kind: 'browser', ref: 'https://a.com/', botId: 'b', title: 'Browser' })
})
test('a legacy handed mark follows its Browser tab and clears when it is taken back', () => {
  const st = mem()
  const tab = botBrowserTab('a', 'https://a.com/')
  st.setItem('boathouse.web.handed', JSON.stringify(['browser:https://a.com/']))
  assert.equal(isHanded(tab.id!, st), true)
  markHanded(tab.id!, false, st)
  assert.equal(isHanded(tab.id!, st), false)
})
test('page context rides as a web attachment, never as message prose', () => {
  const c = { title: 'A  page', url: 'https://www.example.com/a', selection: 'line one\nline two' }
  assert.equal(hostOf(c.url), 'example.com')
  const u = pageUpload(c)!
  assert.deepEqual(u.web, { title: 'A page', url: 'https://www.example.com/a', selection: 'line one\nline two' })
  assert.equal(pageUpload({ title: 'x', url: '  ' }), null, 'no address, no page context')
})
test('shared badge names the picked Bot first, counts the rest, and sensitive sites cannot share', () => {
  const r = [{ agentId: 'a', agentName: 'Kite' }, { agentId: 'b', agentName: 'Pebble' }]
  assert.equal(sharedLabel([]), null)
  assert.equal(sharedLabel(r.slice(0, 1)), 'Shared with Kite')
  assert.equal(sharedLabel(r, 'b'), 'Shared with Pebble +1')
  assert.equal(canShareLogin('example.com'), true)
  assert.equal(canShareLogin('chase.com'), false)
  assert.equal(canShareLogin(null), false)
})

test('browserWho names whose browser and logins', () => {
  assert.equal(browserWho('bot', 'Hex'), 'Hex\u2019s browser \u00b7 its own logins')
  assert.equal(browserWho('you'), 'Your browser \u00b7 your logins')
  assert.equal(browserWho('chrome'), 'Your Chrome \u00b7 your logins')
})

test('browser tab labels keep browser ownership when the page title is empty or long', () => {
  assert.equal(browserTabLabel('bot', 'Hex', ''), 'Hex\u2019s browser \u00b7 its own logins')
  assert.equal(browserTabLabel('bot', 'Hex', 'Quarterly Financial Reconciliation and Audit Assistant'), 'Hex\u2019s browser \u00b7 its own logins \u2014 Quarterly Financial Reconciliation and Audit Assistant')
  assert.equal(browserTabLabel('you', undefined, ''), 'Your browser \u00b7 your logins')
})

test('a huge address cannot fill the store: saved as its origin and path, but the open tab still loads all of it', () => {
  const st = mem()
  const long = `https://example.com/app/page?data=${'x'.repeat(200_000)}#${'y'.repeat(1000)}`
  setWebUrl('big', long, st)
  const saved = (JSON.parse(st.getItem('boathouse.web.urls')!) as Record<string, string>).big!
  assert.equal(saved, 'https://example.com/app/page', 'a restart restores the site and path')
  assert.equal(webUrlOf('big', st), long, 'this session the tab that is opening loads the whole address')
  forgetWeb('big', st)
  assert.equal(webUrlOf('big', st), '')
  setWebUrl('ok', 'https://example.com/a?b=1', st)
  assert.equal(webUrlOf('ok', st), 'https://example.com/a?b=1')
})

test('login copy is truthful for a remote server, and main refuses to send cookies to a plain-http one', async () => {
  const { LOGIN_HINT, SHARE_NOTE } = await import('../renderer/src/lib/webTab')
  const { shareRefusal } = await import('../main/remote')
  assert.match(LOGIN_HINT(), /stays on this computer/)
  assert.doesNotMatch(LOGIN_HINT('box.example.com'), /this Mac/)
  assert.match(LOGIN_HINT('box.example.com'), /box\.example\.com/)
  assert.doesNotMatch(SHARE_NOTE('Kite', 'box.example.com'), /this Mac/)
  assert.equal(shareRefusal(undefined), undefined)
  assert.equal(shareRefusal('https://box.example.com'), undefined)
  assert.match(shareRefusal('http://box.example.com') ?? '', /https/)
})
