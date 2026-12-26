import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OwnerSite } from '@boathouse/protocol'
import type { OCommand } from '../renderer/src/lib/omnibox'
import { ago, boxModel, computerRows, libFileOf, libType, tabModel, slashMatch, SLASH, groupJump, modeOf, pagesOf, sessionItem, type BoxComputer, type BoxSource } from '../renderer/src/lib/openBox'

const site = (url: string, title = url, kind: OwnerSite['kind'] = 'visited'): OwnerSite => ({ kind, url, title, at: 1 })
const none = { bookmarks: [], recent: [] }
const src = (o: Partial<BoxSource> = {}): BoxSource => ({ sites: [], home: none, pages: [], files: [], ...o })

test('nothing imported: four actions, no bookmarks, recents or Computer rows, no errors', () => {
  const m = boxModel('', src())
  assert.deepEqual(m.actions.map((r) => r.label), ['New browser page', 'Open a file…', 'From Library', 'Start a coding task…'])
  assert.equal(m.bookmarks.length + m.recent.length + m.computer.length, 0)
  assert.equal(m.all.length, 4)
})

test('imported bookmarks and recent pages follow the actions, each opening a page', () => {
  const m = boxModel('', src({ home: { bookmarks: [site('https://mail.test/', 'Mail', 'bookmark')], recent: [site('https://news.test/', 'News')] } }))
  assert.deepEqual(m.all.map((r) => r.group), ['Open', 'Open', 'Open', 'Open', 'Bookmarks', 'Recent'])
  assert.deepEqual(m.bookmarks[0]!.act, { do: 'web', url: 'https://mail.test/' })
})

test('typed text: what Enter does comes first (go to an address, or search)', () => {
  assert.deepEqual(boxModel('example.com', src()).results[0]!.act, { do: 'web', url: 'https://example.com/' })
  const s = boxModel('cheap flights', src())
  assert.match(s.results[0]!.label, /^Search for/)
  assert.equal((s.results[0]!.act as { url: string }).url.includes('cheap%20flights'), true)
})

test('typed text also finds open pages, history and Library files', () => {
  const pages = pagesOf([{ id: 'web:w1', kind: 'web', botId: 'a', ref: 'w1', title: 'Lisbon guide' }, { id: 'web:w2', kind: 'web', botId: 'a', ref: 'w2', title: 'New page' }], (r) => ({ w1: 'https://travel.test/lisbon', w2: '' }[r] ?? ''))
  assert.equal(pages.length, 1) // a blank page is not a page
  const m = boxModel('lisbon', src({ pages, sites: [site('https://travel.test/lisbon/food', 'Lisbon food')], files: [{ item: { type: 'file', id: 'f1', title: 'Lisbon plan.md' }, botId: 'a', updatedAt: 5 }] }))
  assert.deepEqual(m.results.map((r) => r.group), ['Open', 'Files', 'Pages open', 'History'])
  assert.deepEqual(m.results[2]!.act, { do: 'switch', id: 'web:w1' })
  assert.equal((m.results[1]!.act as { item: { kind: string } }).item.kind, 'file')
})

test('file mode lists Library files newest first', () => {
  const m = boxModel('', src({ fileMode: true, files: [{ item: { type: 'file', id: 'a', title: 'Old' }, botId: 'a', updatedAt: 1 }, { item: { type: 'canvas', id: 'b', title: 'New' }, botId: 'a', updatedAt: 9 }] }))
  assert.deepEqual(m.results.map((r) => r.label), ['New', 'Old'])
})

test('file mode narrows by the typed name and never offers a web search', () => {
  const files = [{ item: { type: 'file' as const, id: 'a', title: 'notes.md' }, botId: 'a', updatedAt: 1 }, { item: { type: 'file' as const, id: 'b', title: 'plan.md' }, botId: 'a', updatedAt: 2 }]
  assert.deepEqual(boxModel('notes', src({ fileMode: true, files })).results.map((r) => r.label), ['notes.md'])
}) 

test('the address bar: the same rows start from the current address (a go row first), so Enter loads it', () => {
  const m = boxModel('http://127.0.0.1:3000/', src())
  assert.equal(m.results[0]!.id, 'go')
  assert.deepEqual(m.results[0]!.act, { do: 'web', url: 'http://127.0.0.1:3000/' })
})


const computer: BoxComputer = {
  screens: [{ botId: 'a', name: 'Scout', state: 'running' }],
  sessions: [
    { id: 'old', botId: 'a', title: 'Fix flaky login test', status: 'done', startedAt: 10, repo: 'boathouse' },
    { id: 'bad', botId: 'a', title: 'Migrate schema', status: 'failed', startedAt: 20 },
    { id: 'run', botId: 'a', title: 'Fix checkout', status: 'running', startedAt: 5, repo: 'trip-planner' },
    { id: 't1', botId: 'a', title: 'zsh', status: 'running', terminal: true, startedAt: 1 },
  ],
}

test('every row has a kind and a type hint', () => {
  const m = boxModel('', src({ computer, home: { bookmarks: [site('https://mail.test/', 'Mail', 'bookmark')], recent: [] } }))
  for (const r of m.all) { assert.ok(r.kind, r.id); assert.ok(r.hint, r.id) }
  const t = boxModel('fix', src({ computer, files: [{ item: { type: 'canvas', id: 'c', title: 'Fix list' }, botId: 'a', updatedAt: 1 }] }))
  assert.deepEqual(t.results.map((r) => r.kind), ['page', 'doc', 'code', 'code'])
})

test('Computer group: the screen first, then sessions with running first and newest next', () => {
  const m = boxModel('', src({ computer }))
  assert.deepEqual(m.computer.map((r) => [r.kind, r.label]), [['computer', "Scout's computer"], ['code', 'Fix checkout'], ['terminal', 'zsh'], ['code', 'Migrate schema'], ['code', 'Fix flaky login test']])
  assert.deepEqual(m.computer.slice(1).map((r) => r.status), ['running', 'running', 'failed', 'done'])
  assert.equal(m.computer[2]!.sub, 'running')
  assert.equal(m.computer[1]!.sub, 'running · trip-planner')
  assert.deepEqual(m.all.map((r) => r.group), ['Open', 'Open', 'Open', 'Open', ...m.computer.map(() => 'Computer')]) // arrows run on through it
})

test('no box and no sessions: no Computer group; a session opens as a code tab through itemFor', () => {
  assert.equal(boxModel('', src({ computer: { screens: [], sessions: [] } })).computer.length, 0)
  const m = boxModel('checkout', src({ computer }))
  const row = m.results.find((r) => r.id === 'session-run')!
  assert.deepEqual(row.act, { do: 'item', item: sessionItem({ id: 'run', botId: 'a', title: 'Fix checkout' }) })
  assert.equal(sessionItem({ id: 'run', botId: 'a', title: 'x' }).ref, 'run')
})

test('typeahead filters every group: by title, by type word; order is Go, Files, Pages open, Computer, History', () => {
  const pages = pagesOf([{ id: 'web:w1', kind: 'web', botId: 'a', ref: 'w1', title: 'Fix list' }], () => 'https://x.test/fix')
  const m = boxModel('fix', src({ pages, computer, sites: [site('https://x.test/fix2', 'Fix 2')], files: [{ item: { type: 'file', id: 'f', title: 'fix.md' }, botId: 'a', updatedAt: 1 }] }))
  assert.deepEqual(m.results.map((r) => r.group), ['Open', 'Files', 'Pages open', 'Computer', 'Computer', 'History'])
  assert.deepEqual(boxModel('terminal', src({ computer })).results.filter((r) => r.group === 'Computer').map((r) => r.label), ['zsh'])
  assert.deepEqual(boxModel('computer', src({ computer })).results.filter((r) => r.group === 'Computer').map((r) => r.kind), ['computer'])
})

test('New coding session opens the Sessions composer and starts nothing', () => {
  const a = boxModel('', src()).actions.find((r) => r.id === 'newcode')!
  assert.deepEqual(a.act, { do: 'compose' })
  assert.equal(boxModel('', src({ coding: false })).actions.some((r) => r.id === 'newcode'), false) // coding off: no Sessions panel to open
})

test('↵ opens, ⇧↵ opens beside, ⌥↵ in the background', () => {
  assert.equal(modeOf({}), 'open')
  assert.equal(modeOf({ shiftKey: true }), 'beside')
  assert.equal(modeOf({ altKey: true }), 'background')
})

test('Tab and ⇧Tab jump between groups, wrapping', () => {
  const g = ['Open', 'Open', 'Files', 'Pages open', 'Pages open', 'Computer'].map((group) => ({ group }) as { group: never })
  assert.equal(groupJump(g, 0, 1), 2)
  assert.equal(groupJump(g, 2, 1), 3)
  assert.equal(groupJump(g, 4, 1), 5)
  assert.equal(groupJump(g, 5, 1), 0) // wraps
  assert.equal(groupJump(g, 4, -1), 3) // to the start of this group first
  assert.equal(groupJump(g, 3, -1), 2)
  assert.equal(groupJump(g, 0, -1), 5)
  assert.equal(groupJump([], 0, 1), 0)
})

const lib = (n: number) => Array.from({ length: n }, (_, i) => ({ item: { type: i % 2 ? 'canvas' as const : 'file' as const, id: `f${i}`, title: `File ${i}` }, botId: 'a', updatedAt: 1_000_000 + i * 3_600_000 }))

const sec = (t: ReturnType<typeof tabModel>, id: string) => t.sections.find((x) => x.id === id)
test('New tab, empty: the Bot\'s computer, its coding sessions, what is running, the Library; no sites and no bookmarks', () => {
  const bare = tabModel('', src())
  assert.deepEqual(bare.all, []) // nothing yet: no tiles for coding, a terminal or the Library, and no empty cards
  const pages = pagesOf([{ id: 'web:w1', kind: 'web', botId: 'a', ref: 'w1', title: 'Lisbon' }], () => 'https://t.test/x')
  const t = tabModel('', src({ pages, computer, coding: true, terminal: true, botId: 'a', files: lib(6), codeSessions: [{ id: 's1', botId: 'a', title: 'Fix login', status: 'running', startedAt: 1, repo: 'web · studio', pill: { label: 'Working', tone: 'info' }, dot: 'run', rank: 2 }, { id: 's2', botId: 'a', title: 'Docs', status: 'done', startedAt: 1, rank: 3 }], home: { bookmarks: [site('https://f.test/', 'F', 'bookmark')], recent: [site('https://old.test/', 'Old')] } }), 1_000_000 + 10 * 3_600_000)
  assert.deepEqual(t.sections.map((x) => x.id), ['computer', 'coding', 'running', 'library'])
  assert.deepEqual(sec(t, 'coding')!.rows.map((r) => [r.label, r.sub, r.dot]), [['Fix login', 'web · studio', 'run'], ['Docs', undefined, 'idle']])
  assert.deepEqual([sec(t, 'coding')!.also!.act, sec(t, 'coding')!.more!.act], [{ do: 'terminal' }, { do: 'compose' }]) // both in its heading
  assert.equal(sec(t, 'computer')!.rows[0]!.label, "Scout's computer")
  assert.equal(sec(t, 'computer')!.rows[0]!.live, true)
  assert.ok(sec(t, 'running')!.rows.every((r) => r.status === 'running' && r.kind !== 'computer'))
  assert.deepEqual(sec(t, 'library')!.rows.map((r) => r.label), ['File 5', 'File 4', 'File 3', 'File 2', 'File 1', 'File 0']) // the newest six
  assert.equal(sec(t, 'library')!.rows[0]!.age, '5 h')
  assert.equal(sec(t, 'library')!.layout, 'recent')
  assert.deepEqual(sec(t, 'library')!.more!.act, { do: 'library' })
  assert.equal(t.all.length, t.sections.reduce((n, x) => n + x.rows.length, 0))
})

test('Local servers: three, and how many more there are, until Show all', () => {
  const servers = [1, 2, 3, 4, 5].map((n) => ({ port: 3000 + n, pid: n, name: 'node', ours: false }))
  const t = sec(tabModel('', src({ servers })), 'servers')!
  assert.deepEqual([t.rows.length, t.rest], [3, 2])
  const all = sec(tabModel('', src({ servers, allServers: true })), 'servers')!
  assert.deepEqual([all.rows.length, all.rest], [5, undefined])
})

test('New tab Library: it keeps its place while it loads, says so when empty, and no bookmark or favorite shows on the page', () => {
  const home = { bookmarks: [site('https://mail.test/', 'Mail', 'bookmark')], recent: [] }
  const wait = sec(tabModel('', src({ library: 'loading', home })), 'library')!
  assert.deepEqual([wait.wait, wait.empty, wait.rows.length], [true, undefined, 0])
  const none = tabModel('', src({ library: 'ready', home }))
  assert.ok(sec(none, 'library')!.empty && !sec(none, 'library')!.wait)
  assert.deepEqual(none.sections.map((x) => x.id), ['library'])
})

test('New tab, typed: Library (server matches too), open tabs, chats and coding sessions, each under its own heading; Go stays first', () => {
  const f = (id: string, title: string, type = 'PDF') => ({ item: { type: 'file' as const, id, title }, botId: 'a', updatedAt: 1, type })
  const t = tabModel('tax', src({ botId: 'a', own: true, files: [f('1', 'tax.pdf')], found: [f('1', 'tax.pdf'), f('2', 'receipts.pdf')], tabs: [{ tabId: 'd1', botId: 'z', title: 'Tax notes', type: 'Open tab' }],
    chats: [{ botId: 'z', title: 'Taxes', sub: 'you said', entryId: 'e1' }], codeSessions: [{ id: 'c1', botId: 'z', title: 'tax script', status: 'done', startedAt: 1 }, { id: 'c2', botId: 'z', title: 'other', status: 'done', startedAt: 1 }] }))
  assert.deepEqual(t.sections.map((x) => [x.title, x.rows.length]), [['Go', 1], ['Library', 2], ['Open tabs', 1], ['Chats', 1], ['Coding sessions', 1]])
  assert.equal(t.all[0]!.id, 'go')
  assert.equal(sec(t, 'library')!.rows[1]!.sub, 'PDF') // the kind shows
  assert.deepEqual(sec(t, 'open-tabs')!.rows[0]!.act, { do: 'switch', id: 'd1' })
  assert.deepEqual(sec(t, 'chats')!.rows[0]!.act, { do: 'chat', botId: 'z', entryId: 'e1' })
  const other = tabModel('tax', src({ botId: 'b', files: [f('1', 'tax.pdf')], found: [f('2', 'receipts.pdf')], tabs: [{ tabId: 'd1', botId: 'z', title: 'Tax notes', type: '' }], chats: [{ botId: 'z', title: 'Taxes', sub: '' }], codeSessions: [{ id: 'c1', botId: 'z', title: 'tax script', status: 'done', startedAt: 1 }] }))
  assert.deepEqual(other.sections.map((x) => x.title), ['Go']) // another Bot's page finds only that Bot's things
})

test('Library items: a kind in a word, and a Google file opens at its address', () => {
  assert.deepEqual(['a.md', 'b.PDF', 'c.png', 'd.csv', 'e.html', 'f.ts', 'g.zip'].map((title) => libType({ kind: 'file', title })), ['Note', 'PDF', 'Image', 'Spreadsheet', 'Page', 'Code', 'File'])
  const g = libFileOf({ id: 'g', pluginId: 'google', kind: 'google', title: 'Budget', createdAt: 1, updatedAt: 2, author: 'owner', external: { url: 'https://docs.google.com/x', provider: 'google' } }, 'a')!
  assert.deepEqual(tabModel('', src({ files: [g] })).sections.find((x) => x.id === 'library')!.rows[0]!.act, { do: 'web', url: 'https://docs.google.com/x' })
})

test('New tab, typed: Go, Library, Open pages, Computer, History, Bookmarks', () => {
  const pages = pagesOf([{ id: 'web:w1', kind: 'web', botId: 'a', ref: 'w1', title: 'Fix notes' }], () => 'https://t.test/fix')
  const t = tabModel('fix', src({ pages, computer, files: [{ item: { type: 'file', id: 'f', title: 'fix.md' }, botId: 'a', updatedAt: 1 }], sites: [site('https://h.test/fix', 'Fix h'), site('https://b.test/fix', 'Fix b', 'bookmark')] }))
  assert.deepEqual(t.sections.map((x) => x.title), ['Go', 'Library', 'Open tabs', 'Coding sessions', 'History'])
  assert.equal(sec(t, 'history')!.rows.length, 2) // the bookmark is a History row
})

test('New tab with a Bot: only that Bot\'s files, sessions, favorites and browser pages; no owner browsing', () => {
  const f = (botId: string, id: string, type: 'file' | 'canvas' = 'canvas') => ({ item: { type, id, title: `${botId}-${id}` }, botId, updatedAt: 5, pinned: true })
  const files = [f('a', '1'), f('b', '2')]
  const pages = pagesOf([
    { id: 'browser:x', kind: 'browser', botId: 'a', ref: 'https://a.test/x', title: 'Ax' }, { id: 'browser:y', kind: 'browser', botId: 'b', ref: 'https://b.test/y', title: 'By' },
    { id: 'web:w', kind: 'web', botId: 'a', ref: 'w', title: 'Mine' }], () => 'https://own.test/')
  const comp: BoxComputer = { screens: [{ botId: 'a', name: 'A', state: 'running' }, { botId: 'b', name: 'B', state: 'running' }], sessions: [{ id: 's1', botId: 'a', title: 'A job', status: 'done', startedAt: 9 }, { id: 's2', botId: 'b', title: 'B job', status: 'done', startedAt: 9 }] }
  const s = src({ botId: 'a', files, pages, computer: comp, home: { bookmarks: [site('https://bm.test/', 'BM', 'bookmark')], recent: [site('https://news.test/', 'News')] }, sites: [site('https://h.test/a', 'hist a')] })
  const labels = (t: ReturnType<typeof tabModel>) => t.all.map((r) => r.label)
  const t = tabModel('', s)
  assert.deepEqual(t.sections.map((x) => x.id), ['computer', 'library'])
  const l = labels(t)
  assert.ok(l.includes('a-1') && l.includes("A's computer"))
  assert.ok(!l.some((x) => /^b-|B job|B's computer|Bee|News|BM/.test(x)))
  const typed = tabModel('a', s)
  assert.ok(!typed.sections.some((x) => x.title === 'History'))
  assert.deepEqual(typed.sections.find((x) => x.title === 'Open tabs')?.rows.map((r) => r.label), ['Ax']) // Bot-driven pages of this Bot only
  assert.ok(!labels(typed).some((x) => /^b-|B job|By|Mine|hist/.test(x)))
  const own = tabModel('a', { ...s, own: true }) // the main Bot's New tab is the owner's: history and the whole Library match, but no other Bot's computer or sessions
  assert.ok(labels(own).includes('hist a'))
  assert.ok(!labels(own).some((x) => /B job|By/.test(x)))
  assert.ok(labels(tabModel('b-', { ...s, own: true })).includes('b-2')) // found by typing; the page itself stays the Bot's own
  assert.ok(!labels(tabModel('', { ...s, own: true })).includes('b-2'))
})

test('ago: minutes, hours, days', () => {
  assert.deepEqual([ago(0, 30_000), ago(0, 5 * 60_000), ago(0, 3 * 3_600_000), ago(0, 2 * 86_400_000)], ['now', '5 m', '3 h', '2 d'])
})

const cmd = (id: string, label: string, o: Partial<OCommand> = {}): OCommand => ({ id, label, run: id, ...o })
const cmds = [cmd('new-bot', 'New bot', { create: true }), cmd('stop-all', 'Stop all Bots', { strict: true }), cmd('toggle-panel', 'Show or hide the panel'), cmd('full-screen', 'Full screen panel'), cmd('preview', 'Open preview…')]

test('> lists app commands; more text narrows them; Stop all needs a deliberate prefix; Open preview is left out', () => {
  const all = boxModel('>', src({ commands: cmds })).results
  assert.deepEqual(all.map((r) => r.label).sort(), ['Full screen panel', 'New bot', 'Show or hide the panel', 'Stop all Bots'])
  assert.ok(all.every((r) => r.group === 'Commands' && r.act.do === 'cmd'))
  assert.deepEqual(boxModel('> full', src({ commands: cmds })).results.map((r) => r.label), ['Full screen panel'])
  assert.ok(!boxModel('>st', src({ commands: cmds })).results.some((r) => r.label === 'Stop all Bots'))
  assert.deepEqual(boxModel('>sto', src({ commands: cmds })).results.map((r) => r.label), ['Stop all Bots'])
  assert.deepEqual(tabModel('>', src({ commands: cmds })).sections.map((x) => x.title), ['Commands'])
})

test("a stopped computer still lists the Bot's screen, marked Stopped, and no generic Computer row anywhere", () => {
  const stopped: BoxComputer = { screens: [{ botId: 'a', name: 'Scout', state: 'stopped' }], sessions: [] }
  const t = tabModel('', src({ computer: stopped, botId: 'a' }))
  const rows = t.sections.find((x) => x.id === 'computer')!.rows
  assert.deepEqual([rows[0]!.label, rows[0]!.sub, rows[0]!.live], ["Scout's computer", 'Stopped', false])
  assert.deepEqual(rows[0]!.act, { do: 'screen', botId: 'a' })
  for (const m of [boxModel('', src({ computer, botId: 'a' })).all, tabModel('', src({ computer, botId: 'a' })).all, boxModel('comp', src({ computer })).results]) assert.ok(!m.some((r) => r.label === 'Computer'))
})

test('Computer: active first (live screen, running sessions), then sessions newest first', () => {
  const c: BoxComputer = { screens: [{ botId: 'a', name: 'S', state: 'stopped' }, { botId: 'b', name: 'L', state: 'running' }], sessions: [
    { id: 'o', botId: 'a', title: 'old', status: 'done', startedAt: 1 }, { id: 'r', botId: 'a', title: 'run', status: 'running', startedAt: 2 }, { id: 'n', botId: 'a', title: 'new', status: 'stopped', startedAt: 9 }] }
  assert.deepEqual(computerRows(c, '', 9).map((r) => r.label), ["L's computer", 'run', 'new', 'old', "S's computer"])
})

test('The New tab shows its own Bot\'s sessions and Library, the main Bot\'s too; typing still finds the rest', () => {
  const one = (id: string, botId: string, o: object = {}) => ({ id, botId, title: `Job ${id}`, status: 'done' as const, startedAt: 1, rank: 3, ...o })
  const f = (id: string, botId: string) => ({ item: { type: 'file' as const, id, title: `Paper ${id}` }, botId, updatedAt: 1 })
  const both = { coding: true, codeSessions: [one('m', 'main'), one('o', 'other'), one('r', 'mac-bot', { away: true })], files: [f('m', 'main'), f('o', 'other')] }
  const shown = (own: boolean, botId: string) => { const t = tabModel('', src({ ...both, own, botId })); return [sec(t, 'coding')!.rows.map((r) => r.label), sec(t, 'library')!.rows.map((r) => r.label)] }
  assert.deepEqual(shown(true, 'main'), [['Job m', 'Job r'], ['Paper m']]) // a session of another computer's Bot has no other page to be on
  assert.deepEqual(shown(false, 'other'), [['Job o'], ['Paper o']])
  const typed = (q: string) => tabModel(q, src({ ...both, own: true, botId: 'main' })).all.map((r) => r.label)
  assert.ok(typed('job').includes('Job o') && typed('paper').includes('Paper o'))
})

test('Coding sessions: the section stays with nothing in it while coding is on, and is gone when it is off', () => {
  const empty = sec(tabModel('', src({ coding: true, terminal: false })), 'coding')!
  assert.deepEqual([empty.rows.length, !!empty.empty, empty.more!.label, empty.also], [0, true, 'New session', undefined])
  assert.equal(sec(tabModel('', src({ coding: false, terminal: true })), 'coding'), undefined)
  assert.deepEqual(tabModel('/code', src({ coding: true })).all.map((r) => r.act), [{ do: 'compose' }])
})

test('New terminal: only when the claude-code plugin is on; typing terminal or shell finds it', () => {
  const rows = (q: string, terminal?: boolean) => tabModel(q, src({ terminal })).all.filter((r) => r.id === 'newterm')
  assert.deepEqual(rows('terminal', true).map((r) => r.act), [{ do: 'terminal' }])
  assert.equal(rows('', true).length + rows('terminal', false).length, 0)
  assert.equal(rows('term', true).length, 1)
  assert.equal(rows('shell', true).length, 1)
  assert.equal(rows('example.com', true).length, 0)
})

test('slash shortcuts: every alias reaches its row; coding, terminal, library, computer', () => {
  const computer: BoxComputer = { screens: [{ botId: 'a', name: 'Ava', state: 'running' }], sessions: [] }
  const s = src({ coding: true, terminal: true, computer, botId: 'a' })
  const want = { startcode: { do: 'compose' }, newterm: { do: 'terminal' }, library: { do: 'library' }, computer: { do: 'screen', botId: 'a' } } as const
  for (const e of SLASH) for (const a of e.aliases) {
    const top = tabModel(`/${a}`, s).all[0]!
    assert.deepEqual(top.act, want[e.row], `/${a}`)
    assert.equal(top.group, 'Shortcuts')
  }
})

test('slash shortcuts: prefix filters, exact alias beats prefix, rows show their aliases', () => {
  const s = src({ coding: true, terminal: true })
  assert.deepEqual(tabModel('/te', s).all.map((r) => r.label), ['New terminal'])
  assert.equal(tabModel('/te', s).all[0]!.alias, '/t /term /terminal')
  assert.equal(tabModel('/c', s).all[0]!.label, 'Start coding session') // /c is coding even though /comp and /computer also start with c
  assert.deepEqual(tabModel('/', s).all.map((r) => r.act.do), ['compose', 'terminal', 'library']) // nothing typed after the slash: all that exist
  assert.deepEqual(slashMatch('/co')!.map((e) => e.row), ['startcode', 'computer'])
  assert.equal(slashMatch('/comp')![0]!.row, 'computer')
  assert.equal(tabModel('/L', s).all[0]!.label, 'Library') // case-insensitive
})

test('slash shortcuts: only destinations that exist; paths and unknown text fall back to Go', () => {
  assert.equal(tabModel('/c', src({ coding: false })).all.some((r) => r.id === 'startcode'), false)
  assert.equal(tabModel('/term', src({ terminal: false })).all.some((r) => r.id === 'newterm'), false)
  assert.equal(tabModel('/comp', src()).all.some((r) => r.group === 'Shortcuts'), false)
  for (const q of ['/Users/x', '/zz', '/t/x', 'c', 'x /t']) {
    assert.equal(slashMatch(q), null, q)
    assert.equal(tabModel(q, src({ coding: true, terminal: true })).all.some((r) => r.group === 'Shortcuts'), false, q)
  }
  assert.equal(tabModel('/Users/x', src()).all[0]!.id, 'go')
})

test('forward <port> on the New tab offers the typed port on linked servers that allow any port', async () => {
  const { typedPort, typedRemote } = await import('../renderer/src/lib/openBox')
  assert.equal(typedPort('forward 8080'), 8080)
  assert.equal(typedPort('fwd 80'), null)
  assert.equal(typedPort('forward 99999'), null)
  const peers = [{ id: 'a', name: 'Studio', any: true }, { id: 'b', name: 'Lab' }]
  assert.deepEqual(typedRemote('forward 8080', peers).map((r) => `${r.peer}:${r.port}`), ['a:8080'])
  const have = [{ peer: 'a', peerName: 'Studio', port: 8080, name: 'x', localPort: 50000, forwardId: 'f' }]
  assert.equal(typedRemote('forward 8080', peers, have)[0]!.localPort, 50000)
})
