import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SETTINGS_PAGE_LABELS, SETTINGS_REGISTRY, type InboxPublish } from '@tabs/protocol'
import { navigable } from './inbox.js'
import { runWidgetAction } from './plugins/core/widgets.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, makeCtx, waitFor } from './testutil.js'

/** Tests of the Inbox shim: `ctx.inbox.publish/retract` post and close `core.notice` cards in the Bot's chat. */
const acted: string[] = []
let want: InboxPublish[] = []
const probe: PluginManifest = {
  id: 'probe', name: 'Probe', icon: 'bell', version: '1.0.0', description: 'Inbox test plugin', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  inbox: { act: async (_c, item, a) => void acted.push(`${item.id}:${a.id}`), reconcile: () => want },
}
const mk = () => {
  acted.length = 0
  want = []
  const m = makeCtx(new FakeClaude([]), undefined, [probe])
  const main = m.ctx.agents.ensureMain()
  const cards = () => m.ctx.tx.page(main.id, undefined, 100).filter((e) => e.body.kind === 'widget' && e.body.type === 'core.notice')
  const item = (o: Partial<InboxPublish> = {}): InboxPublish => ({ id: 'probe:1', pluginId: 'probe', agentId: main.id, kind: 'question', title: 'Needs you', summary: 'Do the thing', actionable: true, href: `chat/${main.id}`, actions: [{ id: 'go', label: 'Go' }, { id: 'own', label: 'Own', ownerOnly: true }], ...o })
  return { ...m, main, cards, item }
}

const wide: PluginManifest = { ...probe, id: 'wideprobe', inbox: { approvalSummaryMax: 5000 } }

test('approval summary limit: only a built-in approval card with approvalSummaryMax goes past 300; clamped to 300..5000', () => {
  const m = makeCtx(new FakeClaude([]), undefined, [wide])
  try {
    const main = m.ctx.agents.ensureMain()
    const post = (pluginId: string, kind: string, summary: string, id = `${pluginId}:${kind}:${summary.length}`) =>
      m.ctx.inbox.publish({ id, pluginId, agentId: main.id, kind, title: 't', summary, actionable: true, actions: [{ id: 'go', label: 'Go' }] } as InboxPublish).summary
    const text = `${'a'.repeat(40)}\n`.repeat(100) // 4100 chars, many lines
    // not built-in: 300, one line, even with the field
    const third = post('wideprobe', 'approval', text)
    assert.ok(third.length <= 300 && !third.includes('\n'), 'third-party plugin cannot raise the limit')
    // built-in but not an approval: 300 one line
    const q = post('botcomputer', 'question', text)
    assert.ok(q.length <= 300 && !q.includes('\n'))
    // built-in approval: lines kept, long
    const a = post('botcomputer', 'approval', text)
    assert.ok(a.length > 4000 && a.includes('\n'))
    assert.equal(post('botcomputer', 'approval', 'x'.repeat(6000)).length, 5000, 'cut at the ceiling')
    const bc = m.ctx.plugins.get('botcomputer')!.inbox as { approvalSummaryMax?: number }
    const orig = bc.approvalSummaryMax
    try {
      bc.approvalSummaryMax = 99999
      assert.equal(post('botcomputer', 'approval', 'y'.repeat(6000)).length, 5000)
      bc.approvalSummaryMax = 10
      assert.equal(post('botcomputer', 'approval', 'z'.repeat(1000)).length, 300)
      bc.approvalSummaryMax = Number.NaN
      assert.equal(post('botcomputer', 'approval', 'w'.repeat(1000)).length, 300)
    } finally { bc.approvalSummaryMax = orig }
  } finally { m.cleanup() }
})

test('publish posts a card in the Bot chat; republish updates it in place; a new revision posts a new message; retract closes it', () => {
  const s = mk()
  try {
    s.ctx.inbox.publish(s.item({ revision: 'a' }))
    assert.equal(s.cards().length, 1)
    s.ctx.inbox.publish(s.item({ revision: 'a', summary: 'Still waiting' }))
    assert.equal(s.cards().length, 1)
    assert.match((s.cards()[0]!.body as { fallback: string }).fallback, /Still waiting/)
    s.ctx.inbox.publish(s.item({ revision: 'b' }))
    assert.equal(s.cards().length, 2)
    assert.equal((s.cards()[0]!.body as { state: string }).state, 'done') // the older card is closed
    assert.equal((s.cards()[1]!.body as { state: string }).state, 'active')
    s.ctx.inbox.retract('probe:1')
    assert.equal((s.cards()[1]!.body as { state: string }).state, 'done')
    assert.equal(s.ctx.inbox.get('probe:1'), undefined)
    s.ctx.inbox.publish(s.item({ revision: 'b' })) // after a retract the same id comes back as a new message
    assert.equal(s.cards().length, 3)
  } finally { s.cleanup() }
})

test('untrusted text is cleaned and secrets redacted; bad links are dropped', () => {
  const s = mk()
  try {
    s.ctx.inbox.publish(s.item({ title: 'Hi‮\nthere sk-ant-api03-abcdefghijklmnopqrstuvwxyz', actions: [{ id: 'x', label: 'Open', url: 'javascript:alert(1)', navigate: 'connect:../x' }] }))
    const d = s.cards()[0]!.body as { data: { title: string; actions: { url?: string; navigate?: string }[] } }
    assert.equal(/[‮\n]|sk-ant/.test(d.data.title), false)
    assert.equal(d.data.actions[0]!.url, undefined)
    assert.equal(d.data.actions[0]!.navigate, undefined)
  } finally { s.cleanup() }
})

test('a card link opens an app or a real Settings page, at a row that is on one; anything else is dropped', () => {
  for (const x of Object.keys(SETTINGS_PAGE_LABELS)) assert.equal(navigable(`settings:${x}`), true, x)
  for (const x of SETTINGS_REGISTRY) assert.equal(navigable(`settings:data#${x.id}`), !x.section.startsWith('bot/'), x.id) // a row in the Bot editor is on no Settings page
  for (const x of ['connect:google', 'connect:google:a%40b.c', 'settings:bots']) assert.equal(navigable(x), true, x)
  for (const x of [
    'settings', 'settings:', 'settings:nope', 'settings:bots#about.database', 'settings:health', 'settings:constructor', 'settings:Data', 'settings:data/', 'settings:data?x=1', ' settings:data', 'settings:data\n',
    'settings:data#', 'settings:data#no.such-row', 'settings:nope#about.database', 'settings:data#about.database#x', 'settings:data#about.database\n', 'settings:integrations/x',
    'https://x.test', 'javascript:alert(1)', 'chat:x', 'pref:full-urls', 'bot:memory', 'connect:', 'connect:../x', 'connect:google:a b', 'connect:google\n',
  ]) assert.equal(navigable(x), false, x)
  const s = mk()
  try {
    s.ctx.inbox.publish(s.item({ items: [{ text: 'Disk', label: 'Open', navigate: 'settings:data#about.database' }, { text: 'Bad', label: 'Open', navigate: 'settings:nope' }], actions: [{ id: 'a', label: 'Open', navigate: 'settings:safety' }, { id: 'b', label: 'Bad', navigate: 'settings:data#nope' }] }))
    const d = (s.cards()[0]!.body as { data: { items: { navigate?: string; label?: string }[]; actions: { navigate?: string }[] } }).data
    assert.deepEqual(d.items.map((i) => [i.navigate, i.label]), [['settings:data#about.database', 'Open'], [undefined, undefined]])
    assert.deepEqual(d.actions.map((a) => a.navigate), ['settings:safety', undefined])
  } finally { s.cleanup() }
})

test('an item raised for a hidden or unknown session owner lands in the main Bot chat', () => {
  const s = mk()
  try {
    for (const agentId of ['rt:abc', 'hb:xyz', 'worker-1', '']) s.ctx.inbox.publish(s.item({ id: `probe:${agentId || 'none'}`, agentId }))
    assert.equal(s.cards().length, 4)
    assert.ok(s.cards().every((e) => e.agentId === s.main.id && e.sessionId === s.main.currentSessionId))
  } finally { s.cleanup() }
})

test('boot reconcile re-posts what still waits and closes what does not', () => {
  const s = mk()
  try {
    s.ctx.inbox.publish(s.item({ id: 'probe:stale' }))
    want = [s.item({ id: 'probe:live' })]
    s.ctx.inbox.reconcile()
    assert.ok(s.ctx.inbox.get('probe:live'))
    assert.equal(s.ctx.inbox.get('probe:stale'), undefined)
  } finally { s.cleanup() }
})

type Cards = ReturnType<typeof mk>
const noticesOf = (s: Cards) => s.cards().map((e) => e.body as unknown as { state: string; data: { closed?: boolean; summary: string } })
const openOf = (s: Cards) => noticesOf(s).filter((b) => b.state === 'active' || !b.data.closed)
const cycle = (s: Cards, n: number) => { for (let i = 0; i < n; i++) { s.ctx.inbox.publish(s.item()); s.ctx.inbox.retract('probe:1') } }

test('a notice that came back 60 times still updates in place, runs its button and closes', async () => {
  const s = mk()
  try {
    cycle(s, 60)
    assert.deepEqual([s.cards().length, openOf(s).length], [60, 0])
    s.ctx.inbox.publish(s.item())
    const live = s.ctx.inbox.get('probe:1')
    assert.equal(live?.href, `chat/${s.main.id}?entry=${s.cards().at(-1)!.entryId}`, 'get finds the live card')
    s.ctx.inbox.publish(s.item({ summary: 'Still waiting' }))
    assert.equal(s.cards().length, 61, 'a repeat adds no card')
    assert.deepEqual(openOf(s).map((b) => b.data.summary), ['Still waiting'])
    assert.equal(await s.ctx.inbox.act('probe:1', 'go'), true)
    assert.deepEqual(acted, ['probe:1:go'])
    assert.equal(openOf(s).length, 0)
    s.ctx.inbox.publish(s.item())
    s.ctx.inbox.retract('probe:1')
    assert.deepEqual([s.cards().length, openOf(s).length], [62, 0])
  } finally { s.cleanup() }
})

/** What an older version left behind: past fifty cards nothing closed the next ones, so they are all still open. */
const stuck = (s: Cards) => {
  cycle(s, 54)
  for (const e of s.cards().slice(50)) s.ctx.tx.update(e.entryId, { state: 'active', note: undefined, data: { ...(e.body as { data: object }).data, closed: undefined } } as never)
  assert.equal(openOf(s).length, 4)
}

test('boot closes the cards an older version left open past the fiftieth, except the newest while it still waits', () => {
  const s = mk()
  try {
    stuck(s)
    want = [s.item({ summary: 'Still waiting' })]
    s.ctx.inbox.reconcile()
    assert.equal(s.cards().length, 54, 'no new card')
    assert.deepEqual(openOf(s).map((b) => b.data.summary), ['Still waiting'])
    assert.equal(noticesOf(s).at(-1)!.state, 'active', 'the newest is the one that stays')
    s.ctx.inbox.retract('probe:1')
    assert.equal(openOf(s).length, 0, 'and it closes like any other')
  } finally { s.cleanup() }
})

test('boot closes all of them when the cause is gone, or when the newest was already answered', async () => {
  const s = mk()
  try {
    stuck(s)
    s.ctx.inbox.reconcile() // the plugin wants none
    assert.equal(openOf(s).length, 0)
  } finally { s.cleanup() }
  const t = mk()
  try {
    stuck(t)
    want = [t.item({ id: 'probe:other' })]
    await runWidgetAction(t.ctx, t.cards().at(-1)!.entryId, 'act', { action: 'go' })
    t.ctx.inbox.reconcile()
    assert.deepEqual(t.ctx.inbox.open().map((i) => i.id), ['probe:other'])
  } finally { t.cleanup() }
})

test('holes in the numbers (a deleted Bot took its cards along) hide no card and give no number twice', () => {
  const s = mk()
  try {
    const other = s.ctx.agents.create({ name: 'Other' })
    const post = (agentId: string) => { s.ctx.inbox.publish(s.item({ agentId })); s.ctx.inbox.retract('probe:1') }
    post(other.id); post(s.main.id); post(other.id); post(s.main.id)
    const [second, fourth] = s.cards().map((e) => e.entryId)
    s.ctx.tx.removeAgent(other.id)
    s.ctx.inbox.publish(s.item())
    assert.ok(s.ctx.inbox.get('probe:1'))
    assert.equal(openOf(s).length, 1)
    s.ctx.inbox.retract('probe:1')
    assert.equal(openOf(s).length, 0)
    // An older version put its next card in the hole: the last one written is the live one, whatever its number.
    const { data } = s.cards()[0]!.body as unknown as { data: { closed?: boolean } }
    const hole = second!.replace(/-1$/, '-2')
    assert.ok(hole !== second && hole !== fourth)
    s.ctx.tx.add(s.main.id, s.main.currentSessionId, { kind: 'widget', pluginId: 'core', type: 'core.notice', data: { ...data, closed: undefined }, fallback: 'x', state: 'active' } as never, undefined, hole)
    assert.ok(s.ctx.inbox.get('probe:1'))
    s.ctx.inbox.retract('probe:1')
    assert.equal(openOf(s).length, 0)
  } finally { s.cleanup() }
})

test('legacy inbox rows are re-posted once (actionable, unarchived) and the table is dropped', () => {
  const s = mk()
  try {
    s.ctx.db.exec('CREATE TABLE inbox(id TEXT PRIMARY KEY, agent_id TEXT, data TEXT NOT NULL)')
    const put = (o: { id: string; [k: string]: unknown }) => s.ctx.db.prepare('INSERT INTO inbox(id, agent_id, data) VALUES(?,?,?)').run(o.id, s.main.id, JSON.stringify(o))
    put({ ...s.item({ id: 'probe:old' }), read: false, archived: false, createdAt: 1 })
    put({ ...s.item({ id: 'probe:archived' }), read: true, archived: true, createdAt: 1 })
    put({ ...s.item({ id: 'probe:info', actionable: false }), read: true, archived: false, createdAt: 1 })
    want = [s.item({ id: 'probe:old' })]
    s.ctx.inbox.reconcile()
    assert.ok(s.ctx.inbox.get('probe:old'))
    assert.equal(s.ctx.inbox.get('probe:archived'), undefined)
    assert.equal(s.ctx.inbox.get('probe:info'), undefined)
    assert.equal(s.ctx.db.prepare("SELECT 1 FROM sqlite_master WHERE name='inbox'").get(), undefined)
  } finally { s.cleanup() }
})

test('an inline action runs once; the second tap is a no-op and ownerOnly needs the owner', async () => {
  const s = mk()
  try {
    s.ctx.inbox.publish(s.item())
    const id = s.cards()[0]!.entryId
    await assert.rejects(runWidgetAction(s.ctx, id, 'act-owner', { action: 'own' }, { kind: 'device' } as never), /home device/)
    await runWidgetAction(s.ctx, id, 'act', { action: 'go' })
    await assert.rejects(runWidgetAction(s.ctx, id, 'act', { action: 'go' }), /Already done/)
    assert.equal(await s.ctx.inbox.act('probe:1', 'go'), false)
    assert.deepEqual(acted, ['probe:1:go'])
    assert.equal((s.cards()[0]!.body as { state: string }).state, 'done')
  } finally { s.cleanup() }
})

test('carded: a publisher that already posted its own card adds no notice card; retract is still safe', () => {
  const s = mk()
  try {
    s.ctx.inbox.publish(s.item({ id: 'probe:own-card', carded: true }))
    assert.equal(s.cards().length, 0)
    assert.doesNotThrow(() => s.ctx.inbox.retract('probe:own-card'))
    s.ctx.inbox.publish(s.item({ id: 'probe:plain' }))
    assert.equal(s.cards().length, 1) // without the flag an id outside HAS_CARD still posts
  } finally { s.cleanup() }
})

// ---- items with nothing to click: the Bot says them in words ----
const plain = (s: ReturnType<typeof mk>, o: Partial<InboxPublish> = {}) => s.item({ id: 'probe:plain', kind: 'info', title: 'Calendar is off', summary: 'Reconnect it', actionable: false, actions: undefined, ...o })

test('an item without buttons posts no card and wakes the Bot once; get and list still see it', () => {
  const s = mk()
  try {
    s.ctx.inbox.publish(plain(s))
    assert.equal(s.cards().length, 0)
    assert.equal(s.ctx.inbox.get('probe:plain')?.title, 'Calendar is off')
    assert.equal(s.ctx.inbox.list().length, 1)
    assert.equal(s.wakes.length, 1)
    assert.equal(s.wakes[0]!.botId, s.main.id)
    assert.match(s.wakes[0]!.text, /Calendar is off: Reconnect it/)
    assert.match(s.wakes[0]!.text, /stay quiet/)
    s.ctx.inbox.publish(plain(s)) // same words again
    assert.equal(s.wakes.length, 1)
    s.ctx.inbox.retract('probe:plain') // resolving never wakes
    assert.equal(s.wakes.length, 1)
    assert.equal(s.ctx.inbox.get('probe:plain'), undefined)
  } finally { s.cleanup() }
})

test('changed text wakes again; a burst inside the window is coalesced into one later wake', async () => {
  const s = mk()
  try {
    s.ctx.inbox.wakeGapMs = 60
    s.ctx.inbox.publish(plain(s))
    s.ctx.inbox.publish(plain(s, { summary: 'Reconnect it now' })) // inside the window: held back
    s.ctx.inbox.publish(plain(s, { id: 'probe:two', title: 'Disk is full' }))
    assert.equal(s.wakes.length, 1)
    await waitFor(() => s.wakes.length === 2)
    assert.match(s.wakes[1]!.text, /Reconnect it now/)
    assert.match(s.wakes[1]!.text, /Disk is full/)
    assert.equal(s.cards().length, 0)
  } finally { s.cleanup() }
})

test('quiet items keep state but post no card and wake nobody; items with buttons stay cards and do not wake', () => {
  const s = mk()
  try {
    s.ctx.inbox.publish(s.item({ id: 'probe:q', quiet: true }))
    assert.equal(s.cards().length, 0)
    assert.equal(s.ctx.inbox.get('probe:q')?.title, 'Needs you')
    s.ctx.inbox.publish(s.item())
    assert.equal(s.cards().length, 1)
    assert.equal(s.wakes.length, 0)
  } finally { s.cleanup() }
})

test('a Bot that cannot take an unattended turn: no wake, no card, one next-turn heads-up (deduped)', () => {
  const s = mk()
  try {
    ;(s.ctx.claude as { runsUnattended?: () => boolean }).runsUnattended = () => false
    s.ctx.inbox.publish(plain(s))
    s.ctx.inbox.publish(plain(s)) // same words: not queued twice
    assert.equal(s.wakes.length, 0)
    assert.equal(s.cards().length, 0)
    const n = s.ctx.suggestions.pendingNotices(s.main.id)
    assert.equal(n.length, 1)
    assert.match(n[0]!, /Calendar is off: Reconnect it/)
  } finally { s.cleanup() }
})

test('a failing wake is only logged: it publishes no item that could wake again; boot reconcile never wakes', async () => {
  const s = mk()
  try {
    s.ctx.inbox.sendWake = async () => { throw new Error('boom') }
    s.ctx.inbox.publish(plain(s))
    await new Promise((r) => setTimeout(r, 20))
    assert.deepEqual(s.ctx.inbox.list().map((i) => i.id), ['probe:plain'])
    s.ctx.inbox.sendWake = async (b, t) => void s.wakes.push({ botId: b, text: t })
    want = [plain(s, { id: 'probe:boot', pluginId: 'probe' })]
    s.ctx.inbox.reconcile()
    assert.equal(s.wakes.length, 0)
    assert.ok(s.ctx.inbox.get('probe:boot'))
  } finally { s.cleanup() }
})
