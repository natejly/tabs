import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { openSettingsPage } from '../settingsNav'

// CHAT_ACTIVITY_SHOTS=<dir> saves screenshots; CHAT_ACTIVITY_CPU=<file.json> runs the CPU comparison (slow, wants a quiet machine) and writes its results there.
const SHOTS = process.env.CHAT_ACTIVITY_SHOTS
const CPU_OUT = process.env.CHAT_ACTIVITY_CPU
const ENTRIES = {
  'chat-activity': { match: 'chat activity hold', tool: 'calendar_list', input: {}, holdMs: 6000 },
  'chat-activity-long': { match: 'chat activity long', tool: 'calendar_list', input: {}, holdMs: 45_000 },
}
let before = ''
let nextBot = 0 // each test works in its own Bot so a turn still holding never leaks into the next (cycles Bot 05-24; the CPU scenarios wait for the turn to end)
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ page, env }) => { // the page is shared by the worker
  writeFileSync(env.fakeScript, before)
  await page.emulateMedia({ reducedMotion: null })
  await page.evaluate(async () => { try { localStorage.removeItem('boathouse.avatarPresence') } catch { /* */ } try { await (window as any).desktop?.setDevMode?.(false) } catch { /* */ } })
})

const bot = () => `Bot ${String(5 + (nextBot++ % 20)).padStart(2, '0')}`
const openBot = (page: Page, name: string) => openBotChat(page, name) // the Bot's own row: Enter takes the first hit, and chat text other specs left can outrank it (also waits for that Bot's own composer)
async function ask(page: Page, text: string, name = bot()) {
  await openBot(page, name)
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text); await box.press('Enter')
}
const row = (page: Page) => page.locator(`${SHOWN_CHAT} .typing-row`)
// Our turn's row, not a first-open setup turn's that may end under us.
const ourTurn = (page: Page) => expect.poll(() => row(page).innerText(), { timeout: 20_000 }).toMatch(/Reading your calendar|Thinking/) // the phrase clears 1.5 s after its tool ends
const shot = async (page: Page, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await row(page).screenshot({ path: `${SHOTS}/${name}-row.png` }); await page.screenshot({ path: `${SHOTS}/${name}-window.png` }) } }
const prefOff = (page: Page) => page.evaluate(() => localStorage.setItem('boathouse.avatarPresence', '0'))

test('working row: mini Bot, running shimmer, plain phrase, compositor-only, gone with the turn', async ({ page }) => {
  await ask(page, 'chat activity hold')
  const mini = page.locator(`${SHOWN_CHAT} .typing-row .ava-mini`)
  await expect(mini).toBeVisible({ timeout: 20_000 })
  await ourTurn(page)

  await test.step('a. mini Bot is the Crewmate character, ~28px, hidden from AT', async () => {
    // poll: a Bot's first-open setup turn can show the row before ours (layout still settling)
    await expect.poll(async () => { const b = await mini.boundingBox(); return !!b && b.width > 25 && b.width < 32 && b.height > 25 && b.height < 32 }).toBe(true)
    await expect(mini.locator('.crewmate')).toHaveCount(1)
    await expect(mini.locator('img, [class*="app-icon"]')).toHaveCount(0)
    await expect(mini).toHaveAttribute('aria-hidden', 'true')
  })

  const line = page.locator(`${SHOWN_CHAT} .typing-row .activity-line.shimmer`)
  await test.step('b. the status text has the one subtle shimmer: a neutral band, no hue', async () => {
    const info = await line.evaluate((el) => ({ anims: el.getAnimations().map((a) => (a as CSSAnimation).animationName).filter((n) => n === 'shimmer-text'), fill: getComputedStyle(el).webkitTextFillColor, img: getComputedStyle(el).backgroundImage }))
    expect(info.anims).toEqual(['shimmer-text'])
    expect(info.img).toContain('linear-gradient')
    expect(info.img).not.toContain('--bot')
    expect(info.fill).toBe('rgba(0, 0, 0, 0)')
    const w = await line.evaluate((el) => ({ own: el.getBoundingClientRect().width, parent: el.parentElement!.getBoundingClientRect().width }))
    expect(w.own, 'the line hugs its text').toBeLessThan(260)
  })

  await test.step('c. plain phrase, never the raw tool id', async () => {
    await expect.poll(() => row(page).innerText(), { timeout: 20_000 }).toContain('Reading your calendar') // a first-open setup turn may show Thinking first
    expect(await row(page).innerText()).not.toContain('calendar_list')
    await expect(page.locator(`${SHOWN_CHAT} .typing-row [role="status"]`)).toHaveCount(1) // the live region stays one stable element
  })

  await test.step('d. the Crewmate draws from the shared ticker: no Web Animations on its SVG parts, and any that exist are transform/opacity on HTML elements', async () => {
    const r = await mini.evaluate((el) => el.getAnimations({ subtree: true }).map((a) => {
      const e = a.effect as KeyframeEffect
      const props = new Set(e.getKeyframes().flatMap((k) => Object.keys(k)).filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)))
      return { html: e.target instanceof HTMLElement, svg: e.target instanceof SVGElement, props: [...props] }
    }))
    for (const x of r) { expect(x.svg).toBe(false); expect(x.html).toBe(true); expect(x.props.every((p) => ['transform', 'opacity', 'scale', 'translate', 'rotate'].includes(p)), x.props.join()).toBe(true) }
  })
  await shot(page, 'working')

  await expect(row(page)).toHaveCount(0, { timeout: 30_000 })
  await expect(page.locator('.ava-mini')).toHaveCount(0)
})

test('dev mode: the tool card reads plain too', async ({ page }) => {
  await page.evaluate(async () => { await (window as any).desktop.setDevMode(true) })
  await page.reload(); await page.locator('.rail').waitFor()
  await ask(page, 'chat activity hold')
  const card = page.locator('.tool-row').last() // the Bot may hold older tool cards from other specs: this turn's is the newest
  await expect(card.locator('.tool-label')).toHaveText('Read your calendar', { timeout: 20_000 })
  await expect(card.locator('.tool-head')).not.toContainText('calendar_list')
})

test('e. reduced motion: nothing runs in the row, text is plain, the pose stays', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await ask(page, 'chat activity hold')
  const mini = page.locator(`${SHOWN_CHAT} .typing-row .ava-mini`)
  await expect(mini).toBeVisible({ timeout: 20_000 })
  await ourTurn(page)
  await expect.poll(() => row(page).evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').map((a) => (a as CSSAnimation).animationName)), { message: 'no animation runs under reduced motion' }).toEqual([])
  const st = await page.locator(`${SHOWN_CHAT} .typing-row .activity-line.shimmer`).evaluate((el) => ({ img: getComputedStyle(el).backgroundImage, fill: getComputedStyle(el).webkitTextFillColor }))
  expect(st.img).toBe('none'); expect(st.fill).not.toBe('rgba(0, 0, 0, 0)')
  await expect(mini.locator('.crewmate')).toBeVisible()
  expect((await mini.locator('.crewmate').boundingBox())!.width).toBeGreaterThan(20)
  await shot(page, 'reduced')
})

test('f. avatar pref off (no Settings row any more, the per-device key stays): no mini Bot, the text stays; back on restores it', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'General')
  await expect(page.locator('.set-row', { hasText: 'Animated avatar' })).toHaveCount(0) // removed from Settings: avatars are animated by default
  await prefOff(page)
  await page.reload(); await page.locator('.rail').waitFor()
  const name = bot()
  await ask(page, 'chat activity hold', name)
  await ourTurn(page)
  await expect(page.locator(`${SHOWN_CHAT} .typing-row .activity-line`)).toContainText('Reading your calendar')
  await expect(page.locator('.ava-mini')).toHaveCount(0)
  await expect(row(page)).toHaveCount(0, { timeout: 30_000 })
  await page.evaluate(() => localStorage.removeItem('boathouse.avatarPresence'))
  await page.reload(); await page.locator('.rail').waitFor()
  await ask(page, 'chat activity hold', bot())
  await expect(page.locator(`${SHOWN_CHAT} .typing-row .ava-mini`)).toBeVisible({ timeout: 20_000 })
  await ourTurn(page)
})

test('g. the child-work status link keeps the shimmer gradient and no button fill (it once lost the gradient to a background shorthand)', async ({ page }) => {
  await openBot(page, bot())
  const r = await page.evaluate(() => {
    const b = document.createElement('button'); b.className = 'activity-line shimmer status-link'; b.textContent = 'x'
    const host = document.createElement('div'); host.className = 'typing-row'; host.append(b); document.querySelector('.cs-chat .chat:not([hidden] *)')!.append(host)
    const cs = getComputedStyle(b), out = { img: cs.backgroundImage, fill: cs.webkitTextFillColor, bgc: cs.backgroundColor }
    host.remove(); return out
  })
  expect(r.img).toContain('linear-gradient')
  expect(r.bgc).toBe('rgba(0, 0, 0, 0)')
})

// CPU: percentCPUUsage is since the last call, so each window is one call to reset and one to read.
type Sample = { total: number; Tab: number; GPU: number; Browser: number }
const sample = async (env: { app: import('@playwright/test').ElectronApplication }): Promise<Sample> => env.app.evaluate(({ app }) => {
  const m = app.getAppMetrics(), by = (t: string) => m.filter((p) => p.type === t).reduce((s, p) => s + p.cpu.percentCPUUsage, 0)
  return { total: m.reduce((s, p) => s + p.cpu.percentCPUUsage, 0), Tab: by('Tab'), GPU: by('GPU'), Browser: by('Browser') }
})
test('h. CPU: idle vs working with the mini Bot off, on, and under reduced motion', async ({ page, env }) => {
  test.skip(!CPU_OUT, 'set CHAT_ACTIVITY_CPU=<output file> to run')
  test.setTimeout(1_800_000)
  const results: { scenario: string; round: number; total: number; Tab: number; GPU: number; Browser: number }[] = []
  const run = async (scenario: string, round: number) => {
    await page.emulateMedia({ reducedMotion: scenario === 'working-reduced' ? 'reduce' : null })
    if (scenario === 'working-off') await prefOff(page); else await page.evaluate(() => localStorage.removeItem('boathouse.avatarPresence'))
    await page.reload(); await page.locator('.rail').waitFor()
    if (scenario === 'idle') await openBot(page, bot()); else await ask(page, 'chat activity long')
    if (scenario !== 'idle') {
      await ourTurn(page)
      expect(await page.locator(`${SHOWN_CHAT} .typing-row .ava-mini`).count(), scenario).toBe(scenario === 'working-off' ? 0 : 1)
      if (scenario === 'working-nomini') { // pref stays on, so the sidebar Bot is mounted: only the mini is removed
        await page.addStyleTag({ content: '.ava-mini{display:none}' })
        await expect(page.locator('.rail .ava-rail .ava').first()).toBeVisible()
        await expect(page.locator(`${SHOWN_CHAT} .typing-row .ava-mini`)).toBeHidden()
      }
    }
    await page.waitForTimeout(1500)
    await sample(env)
    const s: Sample[] = []
    for (let i = 0; i < 6; i++) { await page.waitForTimeout(5000); s.push(await sample(env)) }
    const avg = (k: keyof Sample) => +(s.reduce((a, x) => a + x[k], 0) / s.length).toFixed(2)
    results.push({ scenario, round, total: avg('total'), Tab: avg('Tab'), GPU: avg('GPU'), Browser: avg('Browser') })
    if (scenario !== 'idle') await expect(row(page)).toHaveCount(0, { timeout: 30_000 })
  }
  const all = ['idle', 'working-off', 'working-nomini', 'working-on', 'working-reduced']
  for (let round = 0; round < 3; round++) for (const n of [...all.slice(round), ...all.slice(0, round)]) await run(n, round + 1) // rotated order
  await page.emulateMedia({ reducedMotion: null })
  writeFileSync(CPU_OUT!, JSON.stringify(results, null, 2))
  console.log('scenario\tround\ttotal%\tTab%\tGPU%\tBrowser%')
  for (const r of results) console.log(`${r.scenario}\t${r.round}\t${r.total}\t${r.Tab}\t${r.GPU}\t${r.Browser}`)
})
