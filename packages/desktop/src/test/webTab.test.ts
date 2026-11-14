import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pageChipText, pageRefText, pageUpload } from '../renderer/src/lib/pageContext'
import { botBrowserTab, canShareLogin, sharedLabel, forgetWeb, isHanded, lastWebBot, markHanded, setWebUrl, webUrlOf } from '../renderer/src/lib/webTab'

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
  markHanded('browser:https://a.com/', true, st)
  assert.equal(isHanded('browser:https://a.com/', st), true)
  markHanded('browser:https://a.com/', false, st)
  assert.equal(isHanded('browser:https://a.com/', st), false)
  assert.equal(lastWebBot(['x', 'y'], 'x', st), 'x')
  assert.deepEqual(botBrowserTab('b', 'https://a.com/'), { kind: 'browser', ref: 'https://a.com/', botId: 'b', title: 'Browser' })
})
test('page context rides as a web attachment, never as message prose', () => {
  const c = { title: 'A  page', url: 'https://www.example.com/a', selection: 'line one\nline two' }
  assert.equal(pageChipText(c), 'About this page: A page — https://www.example.com/a')
  assert.equal(pageRefText(c), 'A page · example.com')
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
