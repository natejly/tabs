import assert from 'node:assert/strict'
import { test } from 'node:test'
import { systemTimezone, THEME_IDS, type Settings } from '@boathouse/protocol'
import { kvGet, kvSet } from './db.js'
import { SettingsStore } from './settings.js'
import { FakeClaude, makeCtx } from './testutil.js'

const mk = () => makeCtx(new FakeClaude([]))

test('fresh store follows the system zone', () => {
  const { ctx, cleanup } = mk()
  assert.equal(ctx.settings.get().timezone, '')
  assert.equal(ctx.settings.timezone(), systemTimezone())
  cleanup()
})

const LOOK = ['theme', 'themeLight', 'themeDark', 'chatWidth', 'responseStreaming'] as const
const lookOf = (s: Settings) => LOOK.map((k) => s[k])
const NEW_LOOK = ['orchid-dark', 'orchid', 'orchid-dark', 'wide', 'paragraph']

test('the default look is what a fresh install gets, and an install that saved only some of it keeps those', () => {
  const { ctx, cleanup } = mk()
  try {
    assert.deepEqual(lookOf(ctx.settings.get()), NEW_LOOK)
    kvSet(ctx.db, 'settings', JSON.stringify({ theme: 'light', chatWidth: 'default' }))
    assert.deepEqual(lookOf(new SettingsStore(ctx.db).get()), ['light', 'orchid', 'orchid-dark', 'default', 'paragraph'])
  } finally { cleanup() }
})

test('an existing install keeps its saved look: across a boot, and when it changes something else', () => {
  const { ctx, cleanup } = mk()
  try {
    // Every save writes the whole object, so an install that ever changed one setting holds the old defaults for the rest.
    for (const old of [['dark', 'light', 'dark', 'default', 'full'], ['light', 'cream', 'nord', 'narrow', 'full'], ['system', 'light', 'dark', 'full', 'full']]) {
      const saved = Object.fromEntries(LOOK.map((k, i) => [k, old[i]]))
      kvSet(ctx.db, 'settings', JSON.stringify(saved))
      const s = new SettingsStore(ctx.db)
      assert.deepEqual(lookOf(s.get()), old)
      assert.deepEqual(lookOf(s.put({ docDiffs: false }, 'owner')), old)
      const raw = JSON.parse(kvGet(ctx.db, 'settings')!) as Settings
      assert.deepEqual(lookOf(raw), old, 'the stored values themselves are untouched')
    }
  } finally { cleanup() }
})

test('legacy stuck UTC is reset once; an explicit UTC afterwards sticks', () => {
  const { ctx, cleanup } = mk()
  kvSet(ctx.db, 'settings_tz_migrated', '') // makeCtx already built a store; un-mark it
  kvSet(ctx.db, 'settings', JSON.stringify({ timezone: 'UTC' }))
  assert.equal(new SettingsStore(ctx.db).get().timezone, '')
  const s = new SettingsStore(ctx.db)
  s.put({ timezone: 'UTC' }, 'owner')
  assert.equal(new SettingsStore(ctx.db).get().timezone, 'UTC')
  assert.equal(new SettingsStore(ctx.db).timezone(), 'UTC')
  cleanup()
})

test('an explicit zone resolves to itself', () => {
  const { ctx, cleanup } = mk()
  ctx.settings.put({ timezone: 'Pacific/Auckland' }, 'owner')
  assert.equal(ctx.settings.timezone(), 'Pacific/Auckland')
  cleanup()
})

// Regression: ISSUE-006 — an unknown zone name was saved, then showed up in every prompt's clock and broke new cron routines
// Found by /qa on 2026-10-21
test('an unknown timezone is rejected and the old zone is kept; "" still follows the system', () => {
  const { ctx, cleanup } = mk()
  ctx.settings.put({ timezone: 'Pacific/Auckland' }, 'owner')
  assert.throws(() => ctx.settings.put({ timezone: 'Mars/Base' }, 'owner'), /Unknown timezone/)
  assert.equal(ctx.settings.timezone(), 'Pacific/Auckland')
  ctx.settings.put({ timezone: '' }, 'owner')
  assert.equal(ctx.settings.timezone(), systemTimezone())
  cleanup()
})

test('custom themes: stored whole, selectable by id, and refused when a colour or the css is bad', () => {
  const { ctx, cleanup } = mk()
  const c = { id: 'custom-sea', label: 'Sea', base: 'dark' as const, t: { bg: '#102030' }, css: 'a{color:red}' }
  const out = ctx.settings.put({ customThemes: [c], theme: 'custom-sea', themeDark: 'custom-sea' }, 'owner')
  assert.equal(out.customThemes[0].label, 'Sea')
  assert.equal(out.theme, 'custom-sea')
  assert.throws(() => ctx.settings.put({ customThemes: [{ ...c, t: { bg: 'red' } }] }, 'owner'))
  assert.throws(() => ctx.settings.put({ customThemes: [{ ...c, css: '@import "x.css";' }] }, 'owner'), /@import/)
  assert.throws(() => ctx.settings.put({ customThemes: [{ ...c, id: 'dark' }] }, 'owner'))
  cleanup()
})

test('theme: every theme and system are accepted; the light and dark pair must have the right base', () => {
  const { ctx, cleanup } = mk()
  assert.deepEqual(THEME_IDS.slice(0, 3), ['dark', 'light', 'midnight'])
  assert.equal(ctx.settings.put({ themeLight: 'grove', themeDark: 'nord' }, 'owner').themeDark, 'nord')
  assert.throws(() => ctx.settings.put({ themeLight: 'nord' }, 'owner'), /Not a light theme/)
  assert.throws(() => ctx.settings.put({ themeDark: 'cream' }, 'owner'), /Not a dark theme/)
  for (const theme of THEME_IDS) assert.equal(ctx.settings.put({ theme: theme as 'dark' }, 'owner').theme, theme)
  assert.equal(ctx.settings.put({ theme: 'system' }, 'owner').theme, 'system')
  assert.throws(() => ctx.settings.put({ theme: 'neon' as never }, 'owner'))
  assert.equal(ctx.settings.get().theme, 'system')
  assert.throws(() => ctx.settings.put({ accent: 'teal' as never }, 'owner'))
  cleanup()
})

test('theme migration: known themes stay, system -> the OS at migration time, once', () => {
  const { ctx, cleanup } = mk()
  const run = (theme: string | undefined, osDark: boolean): string => {
    kvSet(ctx.db, 'settings_theme_two_migrated', '')
    kvSet(ctx.db, 'settings', JSON.stringify(theme === undefined ? {} : { theme }))
    return new SettingsStore(ctx.db, () => osDark).get().theme
  }
  for (const t of ['dark', 'solarized-dark', 'nord', 'rose-pine', 'catppuccin-mocha', 'high-contrast', 'light', 'cream', 'solarized-light', 'catppuccin-latte']) assert.equal(run(t, false), t, t)
  assert.equal(run('neon', true), 'dark')
  assert.equal(run('midnight', false), 'midnight')
  assert.equal(run('system', true), 'dark')
  assert.equal(run('system', false), 'light')
  assert.equal(run(undefined, false), 'orchid-dark') // fresh install default
  // saved once: a later boot with the opposite OS appearance leaves it alone
  run('system', false)
  assert.equal(new SettingsStore(ctx.db, () => true).get().theme, 'light')
  cleanup()
})

test('Midnight is a saveable theme and a bogus one is rejected', () => {
  const { ctx, cleanup } = mk()
  try {
    assert.equal(ctx.settings.put({ theme: 'midnight' }, 'owner').theme, 'midnight')
    assert.equal(ctx.settings.get().theme, 'midnight')
    assert.throws(() => ctx.settings.put({ theme: 'neon' }, 'owner'))
  } finally { cleanup() }
})

test('budget holds only the phone alerts switch; old limits are dropped, bad input is still rejected', () => {
  const { ctx, cleanup } = mk()
  try {
    ctx.settings.put({ budget: { ntfy: false, perProvider: { openai: 3 }, perFeature: { chat: 2 } } } as never, 'owner')
    ctx.settings.put({ budget: { dailyUsdTotal: 7 } } as never, 'owner')
    assert.deepEqual(ctx.settings.get().budget, { ntfy: false })
    for (const bad of [{ bogus: 1 }, { ntfy: 'yes' }]) assert.throws(() => ctx.settings.put({ budget: bad } as never, 'owner'), /./)
  } finally { cleanup() }
})

test('lowModel: no key on the Bot provider falls back to a local model only when a local server is up', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const low = ctx.settings.lowModel()
    ctx.settings.lowFallback = undefined
    assert.equal(ctx.settings.lowModel(), low)
    let usable: string | undefined
    ctx.settings.lowFallback = () => usable
    assert.equal(ctx.settings.lowModel(), low)
    usable = 'local:default'
    assert.equal(ctx.settings.lowModel(), 'local:default')
    ctx.settings.put({ reviewerModel: 'openai:gpt-6-luna' }, 'owner') // an explicit pick is never replaced
    assert.equal(ctx.settings.lowModel(), 'openai:gpt-6-luna')
    ctx.settings.put({ model: 'local:phi' }, 'owner')
    assert.equal(ctx.settings.modelFor({ id: 'x', model: '' } as never), 'local:phi') // the main model is untouched
  } finally { cleanup() }
})

test('a Bot follows the live default until it has its own model; turn overrides restore', () => {
  const { ctx, cleanup } = mk()
  try {
    const main = ctx.agents.list().find((a) => a.kind === 'bot')!
    const bot = ctx.agents.update(main.id, { model: '' })
    ctx.settings.put({ model: 'openai:gpt-6.1-sol' }, 'owner')
    assert.equal(ctx.settings.modelFor(bot), 'openai:gpt-6.1-sol')
    ctx.settings.put({ model: 'local:phi' }, 'owner')
    assert.equal(ctx.settings.modelFor(ctx.agents.get(main.id)!), 'local:phi')
    const own = ctx.agents.update(main.id, { model: 'openai:gpt-6.1-sol' })
    ctx.settings.put({ model: 'local:other' }, 'owner')
    assert.equal(ctx.settings.modelFor(own), 'openai:gpt-6.1-sol')
    const cleared = ctx.agents.update(main.id, { model: '' })
    assert.equal(ctx.settings.modelFor(cleared), 'local:other')
    ctx.settings.setTurnModel(main.id, 's1', 'local:turn')
    assert.equal(ctx.settings.modelFor(cleared, 's1'), 'local:turn')
    assert.equal(ctx.settings.modelFor(cleared), 'local:other', 'a call outside the turn is on the Bot\'s own model')
    assert.equal(ctx.settings.modelFor(cleared, 's2'), 'local:other', 'another chat of the Bot too')
    ctx.settings.setTurnModel(main.id, 's1', null)
    assert.equal(ctx.settings.modelFor(cleared), 'local:other')
  } finally { cleanup() }
})

test('an older client PUTting a whole-object save keeps it, with any live theme', () => {
  const { ctx, cleanup } = mk()
  ctx.settings.put({ theme: 'light' }, 'owner')
  const whole = { ...ctx.settings.get(), effort: 'high' as const, density: 'compact' as const }
  assert.equal(ctx.settings.put({ ...whole, theme: 'nord' }, 'owner').theme, 'nord')
  assert.equal(ctx.settings.get().effort, 'high')
  assert.equal(ctx.settings.get().density, 'compact')
  assert.equal(ctx.settings.put({ ...whole, theme: 'cream' }, 'owner').theme, 'cream')
  assert.equal(ctx.settings.put({ ...whole, theme: 'system' }, 'owner').theme, 'system', 'system is a live theme again: follow the OS')
  assert.equal(ctx.settings.put({ ...whole, theme: 'dark' }, 'owner').theme, 'dark')
  cleanup()
})

test('tool-call toggles: both new keys start from the old single showToolCalls, and are independent after', () => {
  const { ctx, cleanup } = mk()
  assert.equal(ctx.settings.get().showBotToolCalls, false) // Bot chats hide tool calls by default
  assert.equal(ctx.settings.get().showCodeToolCalls, true) // coding sessions still show them
  kvSet(ctx.db, 'settings', JSON.stringify({ showToolCalls: false })) // an install that had hidden them
  assert.equal(ctx.settings.get().showBotToolCalls, false)
  assert.equal(ctx.settings.get().showCodeToolCalls, false)
  ctx.settings.put({ showCodeToolCalls: true }, 'owner')
  assert.equal(ctx.settings.get().showBotToolCalls, false) // still the migrated value
  assert.equal(ctx.settings.get().showCodeToolCalls, true)
  ctx.settings.put({ showBotToolCalls: true, showCodeToolCalls: false }, 'owner')
  assert.equal(ctx.settings.get().showBotToolCalls, true)
  assert.equal(ctx.settings.get().showCodeToolCalls, false)
  kvSet(ctx.db, 'settings', JSON.stringify({ showToolCalls: false, showBotToolCalls: true })) // a new key wins over the old one
  assert.equal(ctx.settings.get().showBotToolCalls, true)
  assert.equal(ctx.settings.get().showCodeToolCalls, false)
  kvSet(ctx.db, 'settings', JSON.stringify({ showToolCalls: true }))
  assert.equal(ctx.settings.get().showBotToolCalls, true)
  cleanup()
})

test('settings migration: stored Bot tool calls are hidden once; turning them on afterwards sticks; coding sessions are untouched', () => {
  const { ctx, cleanup } = mk()
  const run = (raw: object) => { kvSet(ctx.db, 'settings', JSON.stringify(raw)); ctx.db.prepare("DELETE FROM settings WHERE key='settings_bot_tool_calls_hidden_migrated'").run(); new SettingsStore(ctx.db); return ctx.settings.get() }
  try {
    for (const raw of [{ showBotToolCalls: true }, { showToolCalls: true }, { model: 'x' }, { showBotToolCalls: false }]) assert.equal(run(raw).showBotToolCalls, false, JSON.stringify(raw))
    assert.equal(run({ showBotToolCalls: true, showCodeToolCalls: true }).showCodeToolCalls, true)
    kvSet(ctx.db, 'settings', JSON.stringify({ showBotToolCalls: true })) // chosen after the migration: stays
    new SettingsStore(ctx.db)
    assert.equal(ctx.settings.get().showBotToolCalls, true)
  } finally { cleanup() }
})

test('failures-only tool calls are stored per surface and stay unset until chosen', () => {
  const { ctx, cleanup } = mk()
  assert.equal(ctx.settings.get().botToolFailuresOnly, undefined)
  ctx.settings.put({ botToolFailuresOnly: true, codeToolFailuresOnly: false }, 'owner')
  assert.equal(ctx.settings.get().botToolFailuresOnly, true)
  assert.equal(ctx.settings.get().codeToolFailuresOnly, false)
  cleanup()
})

test('codeTheme: empty (follows the app) unless picked; a pair, a built-in or a custom id is kept; anything else is refused on write and dropped on read', () => {
  const { ctx, cleanup } = mk()
  try {
    assert.equal(ctx.settings.get().codeTheme, '')
    assert.equal(ctx.settings.put({ codeTheme: 'pair:grove' }, 'owner').codeTheme, 'pair:grove')
    assert.equal(ctx.settings.put({ codeTheme: 'nord' }, 'owner').codeTheme, 'nord')
    assert.equal(ctx.settings.put({ theme: 'light' }, 'owner').codeTheme, 'nord') // another save keeps it
    assert.equal(ctx.settings.put({ codeTheme: 'custom-mine' }, 'owner').codeTheme, 'custom-mine')
    for (const bad of ['system', 'no-such-theme', 'pair:nord', 'pair:no-such']) assert.throws(() => ctx.settings.put({ codeTheme: bad }, 'owner'))
    kvSet(ctx.db, 'settings', JSON.stringify({ codeTheme: 'no-such-theme' }))
    assert.equal(ctx.settings.get().codeTheme, '')
    assert.equal(ctx.settings.put({ codeTheme: '' }, 'owner').codeTheme, '')
  } finally { cleanup() }
})

test('renamed themes: ids saved or sent under their old names read as the new ones, so nobody\'s theme changes', () => {
  const { ctx, cleanup } = mk()
  try {
    kvSet(ctx.db, 'settings', JSON.stringify({ theme: 't3-chat-dark', themeLight: 't3-code', themeDark: 't3-code-dark', codeTheme: 'pair:t3-chat' }))
    const s = new SettingsStore(ctx.db).get()
    assert.deepEqual([s.theme, s.themeLight, s.themeDark, s.codeTheme], ['orchid-dark', 'onyx', 'onyx-dark', 'pair:orchid'])
    const p = ctx.settings.put({ theme: 't3-code-dark', themeLight: 't3-chat', themeDark: 't3-chat-dark', codeTheme: 't3-code' }, 'owner') // an older client's whole-object save
    assert.deepEqual([p.theme, p.themeLight, p.themeDark, p.codeTheme], ['onyx-dark', 'orchid', 'orchid-dark', 'onyx'])
    kvSet(ctx.db, 'settings', JSON.stringify({ theme: 'system', codeTheme: 'pair:t3-code' }))
    const q = ctx.settings.get()
    assert.deepEqual([q.theme, q.codeTheme], ['system', 'pair:onyx'])
  } finally { cleanup() }
})

test('Liquid Glass: on at 80 by default; opacity clamps on read and rejects out of range on write', () => {
  const { ctx, cleanup } = mk()
  assert.equal(ctx.settings.get().liquidGlass, true)
  assert.equal(ctx.settings.get().glassOpacity, 80)
  ctx.settings.put({ liquidGlass: false, glassOpacity: 55 }, 'owner')
  const s = new SettingsStore(ctx.db).get()
  assert.equal(s.liquidGlass, false)
  assert.equal(s.glassOpacity, 55)
  assert.throws(() => ctx.settings.put({ glassOpacity: 120 }, 'owner'))
  kvSet(ctx.db, 'settings', JSON.stringify({ glassOpacity: 3, liquidGlass: 'yes' }))
  const c = new SettingsStore(ctx.db).get()
  assert.equal(c.glassOpacity, 40)
  assert.equal(c.liquidGlass, true)
  cleanup()
})
