import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '../fixtures'
import { dismissAddress, openNewTab, PANE } from '../stage'
import { openLibraryFileFull } from '../library'
import { openBotEditor } from '../settingsNav'
import { shotsDir } from '../shots'
import { makeXlsx } from '../../src/test/officeFixtures'
import { appendFileSync, mkdirSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'

// LG-TABS round 5: every tab surface, each in glass, Reduce Transparency, Increase Contrast and glass off (the project supplies light or dark), with a computed-style probe of the selected tab.
// The shots land in $QA_SHOTS_DIR/lg-tabs-surfaces (the main session points it at native-mac/shots/LG-TABS/after-r5); a JSON line per shot goes to manifest.jsonl beside them.
const OUT = shotsDir('lg-tabs-surfaces')
const BOT = 'Bot 02'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
type Variant = 'glass' | 'reduce-transparency' | 'increase-contrast' | 'solid'
const VARIANTS: Variant[] = ['glass', 'reduce-transparency', 'increase-contrast', 'solid']
const classes: Record<Variant, string[]> = { glass: ['glass'], 'reduce-transparency': ['glass', 'glass-solid'], 'increase-contrast': ['glass', 'hi-contrast'], solid: [] }
type Skin = { radius: string; image: string; color: string; outline: string; weight: string }
const skinOf = (l: Locator): Promise<Skin> => l.evaluate((e) => { const s = getComputedStyle(e); return { radius: s.borderTopLeftRadius, image: s.backgroundImage === 'none' ? 'none' : 'gradient', color: s.backgroundColor, outline: `${s.outlineStyle} ${s.outlineWidth}`, weight: s.fontWeight } })
const alpha = (c: string) => { const m = c.match(/[\d.]+/g)!; return m.length > 3 ? Number(m[3]) : 1 }

async function setVariant(page: Page, v: Variant): Promise<void> {
  await page.evaluate((cls) => { const r = document.documentElement.classList; for (const c of ['glass', 'glass-solid', 'hi-contrast']) r.toggle(c, cls.includes(c)) }, classes[v])
  await page.mouse.move(2, 600) // no hover wash while measuring
  await page.waitForTimeout(450) // the colour transition
}

/** Shoot `region` (with a margin) in each variant and check the selected element's computed skin: glass differs from solid, Reduce Transparency has no sheen, Increase Contrast has a 3px outline. */
async function surface(page: Page, theme: string, name: string, region: Locator, selected: Locator, opts: { solidAlike?: boolean; noKeyline?: boolean; joined?: boolean } = {}): Promise<void> {
  const skins = {} as Record<Variant, Skin>
  for (const v of VARIANTS) {
    await setVariant(page, v)
    skins[v] = await skinOf(selected)
    await region.scrollIntoViewIfNeeded()
    const b = (await region.boundingBox())!, vp = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
    const x = Math.max(0, b.x - 12), y = Math.max(0, b.y - 12)
    const clip = { x, y, width: Math.min(b.width + 24, vp.width - x), height: Math.min(b.height + 24, vp.height - y) }
    const file = `${name}__${v === 'solid' ? 'solid' : v === 'glass' ? 'glass' : v}-${theme}.png`
    await page.screenshot({ path: `${OUT}/${file}`, clip })
    appendFileSync(`${OUT}/manifest.jsonl`, JSON.stringify({ surface: name, variant: v, theme, file, skin: skins[v] }) + '\n')
  }
  if (opts.joined) { // the browser strip's front tab is Chrome's joined shape (2026-12-25): the page's opaque surface, no sheen or keyline
    expect(skins.glass.image, `${name}: no sheen`).toBe('none')
    expect(skins.glass.outline, `${name}: no keyline`).toMatch(/^none/)
    expect(alpha(skins.glass.color), `${name}: the page's own surface`).toBe(1)
  } else {
    expect(skins.glass.image, `${name}: glass sheen`).toBe('gradient')
    if (!opts.noKeyline) expect(skins.glass.outline, `${name}: glass keyline`).toMatch(/^solid 1px/)
    expect(alpha(skins.glass.color), `${name}: glass fill`).toBeGreaterThan(0.03)
  }
  expect(skins['reduce-transparency'].image, `${name}: Reduce Transparency has no sheen`).toBe('none')
  expect(alpha(skins['reduce-transparency'].color), `${name}: Reduce Transparency is opaque`).toBe(1)
  expect(skins['reduce-transparency'].outline, `${name}: Reduce Transparency keyline`).toMatch(/^solid 1px/)
  expect(skins['increase-contrast'].outline, `${name}: Increase Contrast outline`).toBe('solid 3px')
  if (!opts.solidAlike && !opts.joined) expect(JSON.stringify(skins.solid), `${name}: glass off differs from glass`).not.toBe(JSON.stringify(skins.glass))
  await setVariant(page, 'glass')
}

const tabs = (page: Page) => page.locator('.top-rail .bs-tab')
async function newPage(page: Page, url = 'about:blank'): Promise<void> {
  const box = page.getByTestId('newtab').getByRole('combobox')
  for (let attempt = 0; attempt < 5 && !(await box.isVisible().catch(() => false)); attempt++) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press(`${MOD}+t`)
    await box.waitFor({ state: 'visible', timeout: 4000 }).catch(() => undefined)
  }
  await box.fill(url); await box.press('Enter')
  await dismissAddress(page)
  await expect(box).toBeHidden({ timeout: 10_000 })
}
/** A page tab that stays loading (the server never answers) and one that plays a tone. */
function wav(): Buffer {
  const rate = 8000, n = rate * 2, b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * 6000), 44 + i * 2)
  return b
}
let srv: Server, port = 0
const held: import('node:http').ServerResponse[] = []
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    if (req.url?.startsWith('/slow')) { held.push(res); res.writeHead(200, { 'content-type': 'text/html' }); res.write('<title>Loading page</title>'); return } // headers sent, body never finished: the tab stays loading
    if (req.url?.startsWith('/tone.wav')) { res.writeHead(200, { 'content-type': 'audio/wav' }); res.end(wav()); return }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end('<title>Tone</title><body>tone<audio src="/tone.wav" autoplay loop></audio>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { for (const r of held) r.destroy(); srv.close() })

test.beforeEach(() => mkdirSync(OUT, { recursive: true }))
test.afterEach(async ({ page }) => { await setVariant(page, 'glass').catch(() => {}) })

test('browser strip: five tabs with a pinned, a loading and an audio tab, and a keyboard-focused selected tab', async ({ page, theme }) => {
  test.setTimeout(300_000)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+i`)
  await expect(page.getByTestId('newtab').getByRole('combobox')).toBeVisible({ timeout: 20_000 })
  await newPage(page, `http://127.0.0.1:${port}/tone`) // plays audio
  // autoplay can lose a race with the first paint on a loaded machine: reload the tone tab up to twice
  for (let attempt = 0; attempt < 4; attempt++) {
    if (await page.locator('.top-rail .bs-aud').first().waitFor({ timeout: 12_000 }).then(() => true, () => false)) break
    // a reload from the keyboard can miss a page that holds focus: blur it first; the last tries open the tone page in a fresh tab
    if (attempt < 2) { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press(`${MOD}+r`) }
    else await newPage(page, `http://127.0.0.1:${port}/tone`)
  }
  await page.locator('.top-rail .bs-aud').first().waitFor({ timeout: 12_000 })
  await newPage(page, 'about:blank')
  await newPage(page, 'about:blank')
  // pin a plain tab: a pinned tab hides its audio button. The context menu can miss the first right-click on a loaded machine: retry until it shows.
  const pin = page.getByRole('menuitem', { name: /^Pin tab/ }).or(page.getByText(/^Pin tab$/)).first()
  await expect(async () => {
    if (!(await pin.isVisible())) await tabs(page).nth(1).click({ button: 'right' })
    await expect(pin).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 30_000 })
  await pin.click()
  await expect(page.locator('.top-rail .bs-tab[data-pinned]')).toHaveCount(1)
  await newPage(page, `http://127.0.0.1:${port}/slow`) // loading, and the selected tab
  await expect(page.locator('.top-rail .bs-spin').first()).toBeVisible({ timeout: 20_000 })
  const spinSeen = true // the spinner can end while the variants are shot (the server has sent its headers); it was on screen when the first shot started
  const audible = await page.locator('.top-rail .bs-aud').first().isVisible()
  const strip = page.locator('.top-rail .bs-scroll').first()
  const sel = page.locator('.top-rail .bs-tab.on').first()
  await surface(page, theme, 'browser-loading-audio', strip, sel, { joined: true })
  // the loading and audio tabs wear the glass too: probe the spinner, the audio button and the dot ring
  const probe = await page.evaluate(() => ({ spin: !!document.querySelector('.top-rail .bs-spin'), aud: !!document.querySelector('.top-rail .bs-aud') }))
  appendFileSync(`${OUT}/manifest.jsonl`, JSON.stringify({ surface: 'browser-loading-audio', theme, note: 'indicators', ...probe, audible }) + '\n')
  expect(spinSeen, 'a loading tab shows its spinner').toBe(true)
  expect(audible, 'the tone page reaches the strip as an audio indicator').toBe(true)
  const aud = page.locator('.top-rail .bs-aud').first()
  expect(await aud.evaluate((e) => getComputedStyle(e).borderTopLeftRadius), 'audio button is a glass circle').not.toBe('0px')

  // keyboard focus on the selected tab in every variant (Reduce Transparency included): the system ring wins over the keyline
  for (const v of VARIANTS) {
    await setVariant(page, v)
    await page.keyboard.press('Shift') // keyboard modality, so :focus-visible matches
    await sel.locator('[role="tab"]').first().focus()
    await page.keyboard.press('Shift')
    const ring = await sel.evaluate((e) => { const s = getComputedStyle(e); return `${s.outlineStyle} ${s.outlineWidth}` })
    const b = (await strip.boundingBox())!
    await page.screenshot({ path: `${OUT}/browser-focus__${v}-${theme}.png`, clip: { x: Math.max(0, b.x - 12), y: Math.max(0, b.y - 12), width: b.width + 24, height: b.height + 24 } })
    appendFileSync(`${OUT}/manifest.jsonl`, JSON.stringify({ surface: 'browser-focus', variant: v, theme, file: `browser-focus__${v}-${theme}.png`, ring }) + '\n')
    if (v !== 'solid') expect(ring, `focused selected tab, ${v}`).toBe('solid 3px')
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  }
})

test('tab groups: your own group and a split pair, with the group name bubble over the strip', async ({ page, theme }) => {
  test.setTimeout(240_000)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+i`)
  await expect(page.getByTestId('newtab').getByRole('combobox')).toBeVisible({ timeout: 20_000 })
  for (let i = 0; i < 3; i++) await newPage(page)
  await tabs(page).nth(1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add tab to new group' }).click()
  const bubble = page.locator('[role="dialog"], .gb, [data-testid="group-bubble"]').first()
  const bubbleShown = await bubble.waitFor({ timeout: 4000 }).then(() => true, () => false)
  const strip = page.locator('.top-rail .bs-scroll').first()
  if (bubbleShown) {
    // a notice over the strip: it must not hide the selected tab's skin, and it follows the theme
    const b = (await bubble.boundingBox())!, s = (await strip.boundingBox())!
    appendFileSync(`${OUT}/manifest.jsonl`, JSON.stringify({ surface: 'group-bubble', theme, bubble: b, strip: s }) + '\n')
    const innerW = await page.evaluate(() => window.innerWidth)
    for (const v of VARIANTS) { await setVariant(page, v); await page.screenshot({ path: `${OUT}/group-bubble__${v}-${theme}.png`, clip: { x: Math.max(0, s.x - 60), y: 0, width: Math.min(innerW - Math.max(0, s.x - 60), Math.max(s.width + 120, b.x + b.width - s.x + 80)), height: b.y + b.height + 16 } }) }
    await setVariant(page, 'glass')
  }
  await page.keyboard.press('Escape')
  await page.locator('.top-rail [data-testid="tab-group"] .bs-tab').first().click() // the group's tab becomes the selected one
  const inGroup = page.locator('.top-rail [data-testid="tab-group"] .bs-tab.on').first()
  await expect(inGroup).toBeVisible()
  await surface(page, theme, 'tab-group', page.locator('.top-rail [data-testid="tab-group"]').first(), inGroup, { joined: true })
})

test('Bot editor sections', async ({ page, env, theme }) => {
  test.setTimeout(180_000)
  await page.reload(); await page.locator('.rail').waitFor()
  await openBotEditor(page, env.throwaway, 'General')
  const tablist = page.locator('.ui-tabs').first()
  await expect(tablist).toBeVisible()
  await surface(page, theme, 'bot-editor-sections', tablist, tablist.locator('[aria-selected="true"]'))
})

test('Office sheet tabs, and the sheet tabs strip (probe)', async ({ page, env, theme }) => {
  test.setTimeout(240_000)
  const api = async (path: string, init: RequestInit = {}) => { const r = await fetch(env.url + path, { ...init, headers: { authorization: `Bearer ${env.token}`, ...(init.headers ?? {}) } }); if (!r.ok) throw new Error(`${path}: ${r.status}`); return r }
  const bot = ((await (await api('/api/agents')).json()) as { id: string; name: string }[]).find((a) => a.name === BOT)!
  const up = async (name: string, data: Uint8Array | string, type: string) => { const fd = new FormData(); fd.set('agentId', bot.id); fd.set('file', new Blob([data as BlobPart], { type }), name); await api('/api/files/upload', { method: 'POST', body: fd }) }
  await up('lgt-sales.xlsx', makeXlsx(), 'application/octet-stream')
  await page.reload(); await page.locator('.rail').waitFor()
  const pane = await openLibraryFileFull(page, BOT, 'lgt-sales.xlsx')
  const xl = pane.locator('.xl-tabs').first()
  await expect(xl).toBeVisible({ timeout: 30_000 })
  await surface(page, theme, 'office-sheet-tabs', xl, xl.locator('.xl-tab.on'), { noKeyline: true })
  // SheetView (docs) draws .sheet-tabs only for a file with two or more sheets, and every .xlsx opens in the Office editor above, so the harness cannot reach it. The strip is ui/Tabs.tsx with an extra class
  // and no CSS of its own: probe the identical markup in the running app (computed style and a shot), beside the real Bot editor and Terminal strips that use the same component.
  await pane.evaluate((el) => {
    const d = document.createElement('div')
    d.setAttribute('data-testid', 'lgt-sheet-tabs-probe'); d.style.cssText = 'position:fixed;top:140px;left:60px;z-index:9999;padding:8px;background:var(--bg)'
    d.innerHTML = '<div class="ui-tabs sheet-tabs" role="tablist" aria-label="Sheets"><button type="button" role="tab" class="ui-tab" aria-selected="true" tabindex="0">Sales</button><button type="button" role="tab" class="ui-tab" aria-selected="false" tabindex="-1">Notes</button></div>'
    el.appendChild(d)
  })
  const probe = pane.getByTestId('lgt-sheet-tabs-probe').locator('.sheet-tabs')
  await surface(page, theme, 'sheet-tabs-probe', probe, probe.locator('[aria-selected="true"]'))
})

test('Terminal tabs in the coding session view', async ({ page, env, theme }) => {
  test.setTimeout(240_000)
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.evaluate(() => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(true))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.evaluate(({ agentId, sessionId }) => {
    window.WebSocket = class { onerror?: () => void; constructor() { setTimeout(() => this.onerror?.()) } close() {} } as never
    const orig = window.fetch.bind(window)
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    const data = { sessionId: 's-live', title: 'refactor', repo: 'api', branch: 'cc/live', state: 'running', live: true, phase: 'running', step: 'Editing', files: [], filesCount: 0, costUsd: 0.1, turns: 1, startedAt: Date.now() - 60_000 }
    const session = { id: 's-live', agentId, repoId: 'r1', cwd: '/repo', title: 'refactor', prompt: 'p', source: 'agent', sdkSessionId: 'sdk-1', state: 'running', live: true, files: [], costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: Date.now() - 60_000 }
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const path = new URL(url, location.href).pathname
      if (path === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'live-1', agentId, sessionId, createdAt: Date.now(), body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "refactor"', data } }] })
      if (path === '/api/coding/terminals') return json([{ id: 's-live', agentId, cli: 'Claude Code', title: 'refactor', startedAt: 1, live: true, interactive: true }])
      if (path === '/api/coding/terminals/s-live/term') return json({ text: '', next: 0, reset: false, source: 'pty' })
      if (path === '/api/coding/terminals/s-live/resize') return json({ ok: true })
      if (path.endsWith('/events')) return json([])
      if (path === '/api/claude-code/sessions') return json([session])
      if (path === '/api/claude-code/sessions/s-live') return json(session)
      if (path === '/api/claude-code/sessions/s-live/repos') return json({ repos: [] })
      if (path === '/api/claude-code/sessions/s-live/refs') return json({ refs: [] })
      if (path.startsWith('/api/claude-code/sessions/s-live/') && !path.endsWith('/term')) return new Response('', { status: 200 }) // details, git, diff...: an empty body fails to parse like the 404 did, without the browser logging a failed load (the fixture treats that as a renderer error)
      if (path === '/api/claude-code/sessions/s-live/term') return json({ text: '', next: 0, reset: false, source: 'pty' })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId })
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  // At 900px (small) the Split puts the chat over the Stage as a drawer (stage.css `.cs-chat.over`), which covers the New tab's rows and takes the click: put it away (Esc) first. At large sizes there is no drawer.
  // Full (⌘O) is the Stage alone at any width: a narrow window's drawer goes away and the New tab's rows are clickable.
  await page.keyboard.press('ControlOrMeta+o')
  await expect(page.locator('.chat-stage .cs-chat.over')).toHaveCount(0)
  await openNewTab(page)
  await page.getByTestId('ntp-start-coding').click()
  await page.locator(PANE).first().waitFor()
  await page.getByTestId('sessions-panel').locator('[data-session="s-live"]').click()
  await page.getByTestId('code-session').locator('.ct-head').click(); await page.keyboard.press('ControlOrMeta+Shift+KeyJ')
  const term = page.getByTestId('code-terminal')
  await expect(term).toBeVisible({ timeout: 30_000 })
  const tv = term.locator('.tv-bar .ui-tabs').first()
  await expect(tv).toBeVisible()
  await surface(page, theme, 'terminal-tabs', tv, tv.locator('[aria-selected="true"]'))
  await page.evaluate(() => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(false))
})
