import type { Entry, FileTree } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const store = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
const { chatKey, flushChatCache, getChat, putChat, resetChatCache } = await import('../renderer/src/lib/chatCache')
const { flushTreeCache, getTree, putTree, resetTreeCache, treeKey } = await import('../renderer/src/lib/treeCache')
const { DRAFT_TTL, expireDrafts, getDraft, resetDraftsCache, setDraft } = await import('../renderer/src/lib/composerDrafts')
const { resetWorkspace, scoped, setWorkspace } = await import('../renderer/src/lib/workspace')

const HOME = 'http://100.64.0.9:4000'
const goHome = () => setWorkspace({ mode: 'remote', fallback: false, homeUrl: HOME }, `${HOME}/`)
const goLocal = () => setWorkspace({ mode: 'local', fallback: true, homeUrl: HOME }, 'http://localhost:4000')
const entry = (text: string): Entry => ({ seq: 1, updatedSeq: 1, entryId: 'e1', agentId: 'a', sessionId: 's', body: { kind: 'assistant_text', text, streaming: false }, createdAt: 1 })
const textOf = (e?: Entry) => (e?.body as { text?: string } | undefined)?.text
const tree = (name: string): FileTree => ({ files: [{ name }], folders: [] }) as unknown as FileTree
const fresh = () => { store.clear(); resetChatCache(); resetTreeCache(); resetDraftsCache(); resetWorkspace() }

test('the same chat id on home and local shows each workspace its own entries, also after a reload', () => {
  fresh()
  goLocal(); putChat(chatKey('a', 's'), { entries: [entry('local copy')], hasMore: false, hasPrev: false })
  goHome(); putChat(chatKey('a', 's'), { entries: [entry('home version')], hasMore: false, hasPrev: false })
  assert.equal(textOf(getChat(chatKey('a', 's'))!.entries[0]), 'home version')
  goLocal()
  assert.equal(textOf(getChat(chatKey('a', 's'))!.entries[0]), 'local copy')
  flushChatCache(); resetChatCache() // reload
  assert.equal(textOf(getChat(chatKey('a', 's'))!.entries[0]), 'local copy')
  goHome()
  assert.equal(textOf(getChat(chatKey('a', 's'))!.entries[0]), 'home version')
})

test('entries saved before origins existed (plain keys) belong to the local workspace, not home', () => {
  fresh()
  store.set('boathouse.chatCache', JSON.stringify({ 'a:s': { e: [entry('old')], m: false, p: false } }))
  store.set('boathouse.fileTrees', JSON.stringify({ 'bot:a': tree('old.md') }))
  store.set('boathouse.drafts', JSON.stringify({ a: 'old draft' }))
  goHome()
  assert.equal(getChat(chatKey('a', 's')), undefined)
  assert.equal(getTree(treeKey('a')), undefined)
  assert.equal(getDraft('a'), '')
  resetChatCache(); resetTreeCache(); resetDraftsCache()
  goLocal()
  assert.equal(textOf(getChat(chatKey('a', 's'))!.entries[0]), 'old')
  assert.equal(getTree(treeKey('a'))!.files.length, 1)
  assert.equal(getDraft('a'), 'old draft')
})

test('file trees and composer drafts are kept apart too', () => {
  fresh()
  goHome(); putTree(treeKey('a'), tree('home.md')); setDraft('a', 'to home')
  goLocal(); putTree(treeKey('a'), tree('local.md')); setDraft('a', 'to local')
  flushTreeCache(); resetTreeCache(); resetDraftsCache()
  assert.equal((getTree(treeKey('a'))!.files[0] as { name: string }).name, 'local.md')
  assert.equal(getDraft('a'), 'to local')
  goHome()
  assert.equal((getTree(treeKey('a'))!.files[0] as { name: string }).name, 'home.md')
  assert.equal(getDraft('a'), 'to home')
})

test('expiring drafts leaves the other server’s alone', () => {
  fresh()
  goHome(); setDraft('a', 'to home'); setDraft('code:1', 'home session')
  goLocal(); setDraft('a', 'to local')
  const later = Date.now() + DRAFT_TTL + 1000
  assert.deepEqual(expireDrafts(later), [{ id: 'a', text: 'to local' }])
  goHome()
  assert.equal(getDraft('a'), 'to home')
  assert.equal(getDraft('code:1'), 'home session')
  goLocal(); setDraft('a', 'to local again'); goHome()
  assert.deepEqual(expireDrafts(later).map((d) => d.text), ['to home', 'home session'])
  goLocal()
  assert.equal(getDraft('a'), 'to local again')
})

test('the origin (not the path or a trailing slash) names the home scope; a plain local run has no prefix', () => {
  fresh()
  setWorkspace({ mode: 'remote', fallback: false }, 'https://box.tail1234.ts.net/some/path')
  assert.equal(scoped('k'), 'https://box.tail1234.ts.net|k')
  setWorkspace({ mode: 'local', fallback: false }, 'http://localhost:4000')
  assert.equal(scoped('k'), 'k')
})

// Several backends: every remote origin gets its own keys, local keeps the plain ones.
const LINUX = 'http://100.99.2.50:4000'
const goBackend = (url: string) => setWorkspace({ mode: 'remote', fallback: false, homeUrl: url }, url)

test('two remote backends and local never share chats, trees, drafts or the saved selection', async () => {
  fresh()
  const { saveState, loadState, stageInit } = await import('../renderer/src/lib/stage')
  goBackend(LINUX); putChat(chatKey('a', 's'), { entries: [entry('linux')], hasMore: false, hasPrev: false }); setDraft('a', 'to linux')
  goBackend(HOME); putChat(chatKey('a', 's'), { entries: [entry('other home')], hasMore: false, hasPrev: false }); setDraft('a', 'to other')
  goLocal(); putChat(chatKey('a', 's'), { entries: [entry('mac')], hasMore: false, hasPrev: false })
  flushChatCache(); resetChatCache(); resetDraftsCache()
  assert.equal(textOf(getChat(chatKey('a', 's'))!.entries[0]), 'mac')
  assert.equal(getDraft('a'), '')
  goBackend(LINUX)
  assert.equal(textOf(getChat(chatKey('a', 's'))!.entries[0]), 'linux')
  assert.equal(getDraft('a'), 'to linux')
  goBackend(`${HOME}/`) // the same origin written with a slash is the same backend
  assert.equal(textOf(getChat(chatKey('a', 's'))!.entries[0]), 'other home')
  assert.equal(scoped('boathouse.selected'), `${HOME}|boathouse.selected`)

  // open tabs: saved per origin, so Linux's tabs never open on another server
  const mem = new Map<string, string>()
  const st = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) }
  const tab = { id: 'web:1', kind: 'web', ref: '1', botId: 'a', title: 'linux tab' }
  goBackend(LINUX)
  saveState({ ...stageInit, items: [tab as never], current: 'web:1' }, st)
  goLocal()
  assert.equal(loadState(st).items.length, 0)
  goBackend(LINUX)
  assert.equal(loadState(st).items.length, 1)
})
