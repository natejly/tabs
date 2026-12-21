import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DEFAULT_SETTINGS } from '@boathouse/protocol'
import { bannerAction, bannerExtras, bounceKind, dockMenuTemplate, wireBannerActions, type BannerAction } from '../main/logic'
import { osAttachFile } from '../main/links'

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const labels = { approve: 'Approve', deny: 'Deny' }

test('NM-024: approval banners carry Approve and Deny; every banner stacks under its Bot', () => {
  const a = bannerExtras({ approval: true, agentId: 'bot-1' }, labels)
  assert.deepEqual(a.actions, [{ type: 'button', text: 'Approve' }, { type: 'button', text: 'Deny' }])
  assert.equal(a.groupId, 'bot-1')
  const chat = bannerExtras({ approval: false, agentId: 'bot-1' }, labels)
  assert.equal(chat.actions, undefined)
  assert.equal(chat.groupId, 'bot-1')
})

test('NM-024: only approvals bounce critical', () => {
  assert.equal(bounceKind(true), 'critical')
  assert.equal(bounceKind(false), 'informational')
})

test('NM-024: an action event with index 0 calls the approve handler with the approval id', async () => {
  const note = new EventEmitter()
  const calls: [number, string][] = []
  const done: (BannerAction | null)[] = []
  wireBannerActions(note, 'ap-7', async (i, id) => { calls.push([i, id]); return { kind: 'resolve', approvalId: id, actionHash: 'h', resolution: 'allow-once' } }, (a) => done.push(a))
  note.emit('action', {}, 0)
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(calls, [[0, 'ap-7']])
  assert.equal(done[0]?.kind, 'resolve')
})

test('NM-024: index 0 approves once, index 1 denies, both echo the card hash; a cut card never approves; a gone approval does nothing', () => {
  const pending = [{ approvalId: 'a', actionHash: 'ha' }, { approvalId: 'c', actionHash: 'hc', detailCut: true }]
  assert.deepEqual(bannerAction(0, 'a', pending), { kind: 'resolve', approvalId: 'a', actionHash: 'ha', resolution: 'allow-once' })
  assert.deepEqual(bannerAction(1, 'a', pending), { kind: 'resolve', approvalId: 'a', actionHash: 'ha', resolution: 'deny' })
  assert.deepEqual(bannerAction(0, 'c', pending), { kind: 'open' })
  assert.equal(bannerAction(1, 'c', pending)?.kind, 'resolve')
  assert.equal(bannerAction(0, 'zzz', pending), null)
  assert.equal(bannerAction(2, 'a', pending), null)
})

test('NM-023: the Dock menu template lists New Chat, the halt toggle and Settings', () => {
  const l = { newChat: 'New Chat', stopAll: 'Stop All Agents', resume: 'Resume', settings: 'Settings…' }
  const ids = (halted: boolean) => dockMenuTemplate({ halted }, l).map((i) => ('type' in i ? '-' : i.id))
  assert.deepEqual(ids(false), ['new-chat', '-', 'stop-all', 'settings'])
  assert.deepEqual(ids(true), ['new-chat', '-', 'resume', 'settings'])
})

test('NM-023: the menu-bar item is opt in, says Quit Tabs and shows no duplicate counter', () => {
  assert.equal(DEFAULT_SETTINGS.menuBarItem, false)
  assert.match(src('main/state.ts'), /menuBarItem: false/)
  const tray = src('main/tray.ts')
  assert.doesNotMatch(tray, /setTitle/)
  assert.match(tray, /t\('Quit Tabs'\)/)
  assert.match(tray, /if \(state\.menuBarItem\)/)
  assert.match(tray, /app\.dock\?\.setMenu\(/)
})

test('NM-023: Open With and a Dock-icon drop attach any listed file type; html stays a page tab', () => {
  assert.deepEqual(osAttachFile('/Users/a/report.PDF'), { path: '/Users/a/report.PDF', name: 'report.PDF', type: 'application/pdf' })
  assert.equal(osAttachFile('/Users/a/x.html'), null)
  assert.equal(osAttachFile('/Users/a/x.exe'), null)
  assert.equal(osAttachFile('relative.png'), null)
  const cfg = src('../electron-builder.config.mjs')
  assert.match(cfg, /CFBundleIconName: 'Tabs'/)
  assert.match(cfg, /name: 'Attachment', role: 'Viewer', rank: 'Alternate'/)
})
