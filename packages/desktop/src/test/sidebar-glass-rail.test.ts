// LG-RAIL: with Liquid Glass on the left side is the classic narrow Bot rail restyled as glass, never Messages-style rows.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const rd = (f: string) => readFileSync(new URL(`../renderer/src/${f}`, import.meta.url), 'utf8')
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '')
const tsx = rd('components/Sidebar.tsx')
const css = strip(rd('liquid-sidebar.css'))
const glassCss = strip(rd('ui/glass.css'))
const rules = (c: string) => [...c.matchAll(/(?:^|(?<=[}{;]))\s*([^{}@;]+?)\s*\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }))

test('no Messages-style rows anywhere: no rail-row markup, row prop, preview, time or name filter', () => {
  assert.doesNotMatch(tsx, /rail-row|row=\{\{|railTime|mainPreview|threadsOf|useThreadsTick|rail-glass-head|asRow/)
  assert.doesNotMatch(tsx, /const hit = |setQ\(/)
  for (const f of ['liquid-sidebar.css', 'components/rail-bots.css', 'plugins/avatar/avatar.css', 'structure.css', 'ui/glass.css']) assert.doesNotMatch(rd(f), /rail-row/, f)
  assert.equal(existsSync(new URL('../renderer/src/lib/railTime.ts', import.meta.url)), false)
})

test('Tile always renders rail-tile wrapped in Tip, with the Bot name as aria-label', () => {
  const tile = tsx.slice(tsx.indexOf('function Tile('), tsx.indexOf('type Menu ='))
  assert.match(tile, /className=\{`rail-tile /)
  assert.match(tile, /aria-label=\{label\}/)
  assert.match(tile, /return <Tip label=\{tip\} side="right">\{btn\}<\/Tip>/)
  assert.doesNotMatch(tile, /useGlass/)
})

test('every Bot tile carries the avatar slot and the classic avatar sizes in glass', () => {
  assert.match(tsx, /<PluginPanels slot="rail-avatar" agentId=\{a\.id\} fallback=\{face\(a\)\} \/>/)
  assert.match(tsx, /size=\{RAIL_AV\}/)
  assert.match(tsx, /size=\{RAIL_FOLDER_AV\}/)
  assert.doesNotMatch(tsx, /glass \? 38/)
})

test('no native title on rail buttons; New Bot goes through Tip', () => {
  assert.doesNotMatch(tsx, /\btitle=\{?['"`]/)
  assert.match(tsx, /<Tip label=\{t\('New Bot'\)\} side="right"><button className="g-round lg rail-new"/)
})

test('the Search tile shows in glass too (the capsule filter is gone)', () => {
  assert.doesNotMatch(tsx, /!glass && <Tile id="more"/)
  assert.match(tsx, /<Tile id="more" shortcut="new"/)
})

test('glass keeps the classic rail width: no --rail-w override, no 304 sidebar tokens', () => {
  assert.doesNotMatch(css, /--rail-w|--rail-live-w|--g-sidebar-w|--g-row-h|--g-av/)
  assert.doesNotMatch(glassCss, /--g-sidebar-w|--g-row-h|--g-av\b/)
})

test('liquid-sidebar.css: every selector is gated, rail tiles use rim and sheen, no blur', () => {
  for (const r of rules(css)) for (const s of r.sel.split(',')) assert.match(s.trim(), /^html\.glass/, s)
  assert.match(css, /html\.glass \.rail-tile::after[^}]*var\(--glass-rim\)/)
  assert.match(css, /html\.glass \.rail-tile[^{]*\{[^}]*var\(--glass-sheen\)/)
  assert.match(css, /--material-control-hover/)
  assert.match(css, /html\.glass \.rail \{[^}]*--material-sidebar/)
  assert.match(css, /margin-top: -41px/)
  assert.match(css, /outline: 3px solid var\(--focus-ring-color\)/)
  assert.doesNotMatch(css, /backdrop-filter/)
})

test('the selected Bot is a tinted rounded-square plate with rim and sheen', () => {
  const plate = rules(css).find((r) => /rail-bot\.active/.test(r.sel) && /--tile-bot/.test(r.body))
  assert.ok(plate)
  assert.match(plate.body, /border-radius: 16px/)
  assert.match(plate.body, /--glass-sheen/)
})

test('Increase Contrast and Reduce Transparency cover the rail tiles', () => {
  assert.match(glassCss, /html\.glass\.hi-contrast \.rail-tile\[data-nav-item\]:focus-visible/)
  assert.match(glassCss, /@media \(prefers-contrast: more\)[\s\S]*?\.rail-tile\[data-nav-item\]:focus-visible/)
  assert.match(glassCss, /html\.glass\.glass-solid \.rail-tile/)
  assert.match(glassCss, /@media \(prefers-reduced-transparency: reduce\)[\s\S]*?html\.glass \.rail-tile \{ background-image: none/)
})

test('blur budget: the glass files declare at most 3 blur layers', () => {
  const all = ['ui/glass.css', 'liquid-sidebar.css', 'liquid-chat.css', 'liquid-overlay.css'].map((f) => strip(rd(f)))
  const selectors = new Set<string>()
  for (const c of all) for (const r of rules(c)) if (/backdrop-filter\s*:\s*blur/.test(r.body)) for (const s of r.sel.split(',')) selectors.add(s.trim().replace(/^html\.glass\s*/, ''))
  for (const s of selectors) assert.match(s, /g-(surface|edge)|settings-scrim/, s)
})

test('liquid-sidebar.css passes the native-mac guards: no hex colour, press is a fill not a scale', () => {
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/)
  for (const r of rules(css)) if (/:active/.test(r.sel)) assert.doesNotMatch(r.body, /\b(scale|transform)\s*:/, r.sel)
})

// LGR-6 classic parity: the Tile markup (the only thing every classic rail item goes through) is the build markup.
test('classic parity: Tile renders the same button and Tip as origin/build with glass off', () => {
  const norm = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean).join('\n')
  const fx = readFileSync(new URL('./fixtures/build-rail-tile-classic.txt', import.meta.url), 'utf8').split('\n').filter((l) => !l.startsWith('//')).join('\n')
  const tile = tsx.slice(tsx.indexOf('function Tile('), tsx.indexOf('type Menu ='))
  const btn = tile.slice(tile.indexOf('<button'), tile.indexOf('</button>') + '</button>'.length)
  const ret = tile.match(/ {2}return <Tip[^\n]*/)![0]
  assert.equal(norm(`${btn}\n${ret}`), norm(fx))
})

test('classic parity: glass-only markup in Sidebar.tsx is just the foot New Bot button', () => {
  const uses = tsx.split('\n').filter((l) => /\bglass\b/.test(l) && !/useGlass/.test(l))
  assert.equal(uses.length, 1)
  assert.match(uses[0]!, /rail-new/)
})
