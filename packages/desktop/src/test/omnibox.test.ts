import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildRows, classifyUrl, commandScore, parseQuery, rowLabel, statusWord, textScore, type OBot, type OCommand, type Source } from '../renderer/src/lib/omnibox'

const NOW = 1_000_000_000_000, DAY = 86_400_000
const bots: OBot[] = [{ id: 'k', name: 'Kite', status: 'idle' }, { id: 'h', name: 'Hex', status: 'working' }, { id: 'n', name: 'Notes', status: 'idle' }]
const src: Source = {
  bots, focusBot: bots[0], now: NOW,
  threads: [
    { id: 't1', botId: 'k', title: 'Plan the Lisbon trip', lastActivityAt: NOW - 2 * 3_600_000 },
    { id: 't2', botId: 'h', title: 'Notes from the vendor call', lastActivityAt: NOW - 5 * DAY },
    { id: 't3', botId: 'k', title: 'Offsite venue shortlist', lastActivityAt: NOW - DAY },
  ],
  items: [
    { kind: 'file', item: { type: 'file', id: 'f1', title: 'notes.md' }, botId: 'k', updatedAt: NOW - 3_600_000 },
    { kind: 'file', item: { type: 'file', id: 'f2', title: 'plan.md' }, botId: 'k', updatedAt: NOW - 9 * DAY },
    { kind: 'canvas', item: { type: 'canvas', id: 'c1', title: 'Venue shortlist' }, botId: 'k', updatedAt: NOW - DAY },
  ],
}
const kinds = (q: string, f?: Parameters<typeof buildRows>[2]) => buildRows(q, src, f).map((r) => r.k)

test('prefixes force the meaning', () => {
  assert.deepEqual(parseQuery('@hex move my 3pm'), { mode: 'bot', name: 'hex', message: 'move my 3pm' })
  assert.deepEqual(parseQuery('?what is localhost:3000'), { mode: 'ask', text: 'what is localhost:3000' })
  assert.deepEqual(parseQuery('~/notes/a.md'), { mode: 'path', text: 'notes/a.md' })
  assert.deepEqual(parseQuery('/plan'), { mode: 'path', text: 'plan' })
  assert.deepEqual(parseQuery('#lisbon'), { mode: 'thread', text: 'lisbon' })
  assert.equal(parseQuery('   ').mode, 'empty')
  // ? is never read as a URL
  assert.deepEqual(kinds('?localhost:3000'), ['ask'])
})

test('URL classification: loopback is a preview, other sites only open in the owner browser', () => {
  assert.deepEqual(classifyUrl('localhost:3000'), { kind: 'local', url: 'http://localhost:3000/' })
  assert.deepEqual(classifyUrl('127.0.0.1:8080/app'), { kind: 'local', url: 'http://127.0.0.1:8080/app' })
  assert.deepEqual(classifyUrl(':5173'), { kind: 'local', url: 'http://localhost:5173/' })
  assert.deepEqual(classifyUrl('https://example.com/a?b=1'), { kind: 'external', url: 'https://example.com/a?b=1' })
  assert.deepEqual(classifyUrl('example.dev'), { kind: 'external', url: 'https://example.dev/' })
  assert.equal(classifyUrl('localhost.evil.com:3000')?.kind, 'external') // not a loopback host
  assert.equal(classifyUrl('http://localhost.evil.com/')?.kind, 'external')
  for (const t of ['notes.md', 'main.ts', 'report.md', 'javascript:alert(1)', 'file:///etc/passwd', 'two words.com', 'a.com\nb.com', '']) assert.equal(classifyUrl(t), null, t)
})

test('URL rows come first, then the Ask row last', () => {
  const l = buildRows('localhost:4000', src)
  assert.equal(l[0]!.k, 'preview')
  assert.equal(l.at(-1)!.k, 'ask')
  const e = buildRows('https://example.com', src)
  assert.deepEqual(e.map((r) => r.k), ['external', 'ask'])
  assert.equal(rowLabel(e[0]!, bots), 'Open in your browser')
  // once the Bot browser tab kind exists it is offered first; the owner's browser stays one row below
  assert.deepEqual(buildRows('https://example.com', { ...src, browser: true }).map((r) => r.k), ['browser', 'external', 'ask'])
  // the in-app Browser tab comes before both; the Bot's browser and the owner's browser stay below it
  const w = buildRows('https://example.com', { ...src, browser: true, web: true })
  assert.deepEqual(w.map((r) => r.k), ['web', 'browser', 'external', 'ask'])
  assert.equal(rowLabel(w[0]!, bots), 'Open in Browser tab')
  assert.deepEqual(buildRows('localhost:4000', { ...src, web: true })[0]!.k, 'preview') // a local server is still a Preview
})

test('Bot name ranks first, even over a newer file with the same word; exact name wins plain text', () => {
  const r = buildRows('notes', src)
  assert.equal(r[0]!.k, 'bot')
  assert.equal((r[0] as { bot: { name: string } }).bot.name, 'Notes')
  assert.equal(r[1]!.k, 'item') // notes.md (newer) above the older vendor-call thread
  assert.equal(r[2]!.k, 'thread')
  assert.equal(r.at(-1)!.k, 'ask')
})

test('scores: exact 100, prefix 80, substring 40, recency adds at most 10', () => {
  assert.equal(textScore('plan', 'plan'), 100)
  assert.equal(textScore('pla', 'Plan the trip'), 80)
  assert.equal(textScore('trip', 'Plan the trip'), 40)
  assert.equal(textScore('zzz', 'Plan the trip'), 0)
  const fresh = buildRows('plan', src).find((r) => r.k === 'thread')!
  assert.ok(fresh)
  // a title prefix on a 2h-old thread beats a 9-day-old exact-ish file? exact (plan.md is prefix 80) vs thread prefix 80 + ~10 recency
  const order = buildRows('plan', src).map((r) => rowLabel(r, bots))
  assert.ok(order.indexOf('Plan the Lisbon trip') < order.indexOf('plan.md'))
})

test('a Bot name also surfaces its threads and canvases', () => {
  const r = buildRows('kite', src).map((x) => x.k)
  assert.equal(r[0], 'bot')
  assert.ok(r.includes('thread') && r.includes('item'))
})

test('empty query: up to 6 recent files and canvases (old threads are found by typing); no new-thread row, no Ask row', () => {
  const r = buildRows('', src)
  assert.ok(!r.some((x) => x.k === 'ask' || x.k === 'thread'))
  assert.ok(r.length <= 6)
  assert.equal(rowLabel(r[0]!, bots), 'notes.md')
})

test('Ask is always last and carries the typed text; no match leaves only Ask', () => {
  const r = buildRows('zzzz qqq', src)
  assert.deepEqual(r.map((x) => x.k), ['ask'])
  assert.equal(rowLabel(r[0]!, bots), 'Ask Kite: zzzz qqq')
  assert.equal(buildRows('lisbon', src).at(-1)!.k, 'ask')
})

test('@name: Bot rows carry the message; ? and path and # modes limit the kinds', () => {
  const r = buildRows('@hex move my 3pm', src)
  assert.equal(r[0]!.k, 'bot')
  assert.equal((r[0] as { message: string }).message, 'move my 3pm')
  assert.deepEqual(kinds('/plan'), ['item', 'ask'])
  assert.deepEqual(kinds('#venue'), ['thread', 'ask'])
})

test('kind filter narrows the rows', () => {
  assert.deepEqual(kinds('shortlist', 'canvas'), ['item', 'ask'])
  assert.deepEqual(kinds('shortlist', 'thread'), ['thread', 'ask'])
  assert.deepEqual(kinds('notes', 'bot'), ['bot', 'ask'])
})

test('status words are plain', () => {
  assert.deepEqual((['idle', 'thinking', 'working', 'waiting'] as const).map(statusWord), ['Ready', 'Thinking', 'Working', 'Needs you'])
})

const cmd = (label: string, o: Partial<OCommand> = {}): OCommand => ({ id: label, label, run: label, ...o })
const commands: OCommand[] = [
  cmd('New bot', { create: true, keywords: 'create bot' }), cmd('New crew', { create: true }), cmd('New routine', { create: true }),
  cmd('Toggle sidebar', { shortcut: '⌘\\', keywords: 'hide show rail' }), cmd('Bots settings'), cmd('Start a task', { always: true }), cmd('Stop all', { strict: true }),
]
const withCmds: Source = { ...src, commands }
const labels = (q: string, f?: Parameters<typeof buildRows>[2]) => buildRows(q, withCmds, f).map((r) => rowLabel(r, bots))

test('`>` shows only commands, all of them when blank, ranked when typed', () => {
  assert.deepEqual(parseQuery('>side'), { mode: 'cmd', text: 'side' })
  const all = buildRows('>', withCmds)
  assert.ok(all.every((r) => r.k === 'cmd'))
  assert.equal(all.filter((r) => r.k === 'cmd').length, commands.length)
  assert.deepEqual(labels('>sidebar'), ['Toggle sidebar'])
  assert.equal(labels('> hide')[0], 'Toggle sidebar') // keyword alias
  assert.ok(!kinds('>notes').some((k) => k === 'bot' || k === 'thread' || k === 'item' || k === 'ask'))
})

test('typing new lists every create command ahead of threads, and offers no new thread', () => {
  const l = labels('new')
  for (const x of ['New bot', 'New crew', 'New routine']) assert.ok(l.includes(x), x)
  assert.ok(!l.some((x) => /new thread/i.test(x)))
  assert.ok(l.slice(0, 3).every((x) => x.startsWith('New')))
})

test('commands rank with the same matcher in All, and have their own filter', () => {
  assert.ok(commandScore('toggle', commands[3]!) >= 80)
  assert.ok(commandScore('tgl', commands[3]!) > 0 && commandScore('tgl', commands[3]!) < 40) // fuzzy is the weak tail
  assert.equal(commandScore('zzz', commands[3]!), 0)
  assert.equal(labels('bots settings', 'command')[0], 'Bots settings')
  assert.ok(!kinds('bots settings', 'thread').includes('cmd'))
  // a Bot name still beats a command that merely contains it
  assert.equal(buildRows('bots', withCmds)[0]!.k, 'cmd') // no Bot called "bots" in this fixture, so the command leads
  assert.equal(buildRows('kite', withCmds)[0]!.k, 'bot')
})

test('Stop all needs a deliberate 3+ letter prefix; Start a task shows for any phrase', () => {
  for (const q of ['st', 'sal', 'opal']) assert.ok(!labels(q).includes('Stop all'), q)
  assert.ok(labels('sto').includes('Stop all'))
  assert.ok(labels('plan my week').includes('Start a task'))
  assert.ok(!labels('plan').includes('Start a task'))
})

test('empty state leads with recents and ends with a short Create group', () => {
  const r = buildRows('', withCmds)
  const create = r.filter((x) => x.k === 'cmd').map((x) => rowLabel(x, bots))
  assert.deepEqual(create, ['New bot', 'New crew', 'New routine'])
  assert.notEqual(r[0]!.k, 'cmd') // Enter on an empty box goes back to recent work, it never starts making a Bot
  assert.deepEqual(r.slice(-3).map((x) => x.k), ['cmd', 'cmd', 'cmd'])
  assert.deepEqual(kinds(''), buildRows('', src).map((x) => x.k)) // no commands supplied: unchanged
})

test('search hits sit after ranked rows and before Ask, under All and Search', () => {
  const hit = { kind: 'chat' as const, id: 'h1', title: 'Vendor call', agentId: 'k' }
  const s: Source = { ...withCmds, hits: [hit] }
  const k = buildRows('vendor', s).map((r) => r.k)
  assert.equal(k.at(-1), 'ask')
  assert.equal(k.at(-2), 'hit')
  assert.deepEqual(buildRows('vendor', s, 'search').map((r) => r.k), ['hit', 'ask'])
  assert.ok(!buildRows('vendor', s, 'thread').some((r) => r.k === 'hit'))
  assert.ok(!buildRows('>vendor', s).some((r) => r.k === 'hit'))
})

const sess = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, botId: 'k', title: `Fix bug ${i}`, repo: 'tabs', state: 'Done', at: NOW - i * 3_600_000 }))
test('empty box lists the 12 newest coding sessions before the create actions', () => {
  const cmds: OCommand[] = [{ id: 'nb', label: 'New bot', run: 'new-bot', create: true }]
  const rows = buildRows('', { ...src, commands: cmds, sessions: sess(20) })
  assert.deepEqual(rows.map((r) => r.k), [...Array(12).fill('session'), 'item', 'item', 'item', 'cmd'])
  assert.deepEqual(buildRows('', { ...src, sessions: sess(20) }, 'session').length, 12)
})
test('typing matches sessions by title and project, and adds full-text matches the title misses once', () => {
  const rows = buildRows('lisbon', { ...src, sessions: [{ ...sess(1)[0]!, title: 'Lisbon deploy' }], sessionHits: [{ ...sess(1)[0]!, title: 'Lisbon deploy' }, { ...sess(2)[1]!, snippet: 'mentions lisbon' }] })
  assert.deepEqual(rows.filter((r) => r.k === 'session').map((r) => (r as { s: { id: string } }).s.id), ['s0', 's1'])
  assert.equal(rowLabel(rows.find((r) => r.k === 'session')!, bots), 'Lisbon deploy')
})
test('a drill command keeps its submenu options searchable at the root', () => {
  const cmds: OCommand[] = [{ id: 'd', label: 'New session in…', run: '', drill: 'New session in ' }, { id: 'p', label: 'New session in tabs', run: 'x', detail: 'Project' }]
  assert.ok(buildRows('new session in ta', { ...src, commands: cmds }).some((r) => r.k === 'cmd' && r.c.id === 'p'))
  assert.deepEqual(buildRows('> New session in ', { ...src, commands: cmds }).map((r) => r.k), ['cmd', 'cmd'])
})
