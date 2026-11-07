import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// STATUS_CLOCK_SHOTS=<dir> saves screenshots. Date.now is skewed in the page instead of waiting a real minute (the tick is real, every 5 s).
const SHOTS = process.env.STATUS_CLOCK_SHOTS
const serverDir = join(dirname(fileURLToPath(import.meta.url)), '../../../server')
const ENTRIES = {
  'status clock long': { match: 'status clock long', tool: 'calendar_list', input: {}, holdMs: 45_000 },
}
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ page, env }) => {
  writeFileSync(env.fakeScript, before)
  await page.evaluate(() => { const w = window as any; if (w.__realNow) { Date.now = w.__realNow; w.__realNow = undefined } }).catch(() => {})
  await page.emulateMedia({ reducedMotion: null })
})

async function ask(page: Page, text: string, name: string) {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator('.composer')).toBeVisible()
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text); await box.press('Enter')
}
const line = (page: Page) => page.locator('.typing-row .activity-line')
const skew = (page: Page, ms: number) => page.evaluate((n) => { const w = window as any; w.__realNow ??= Date.now; const o = w.__realNow; Date.now = () => o() + n }, ms)
const shot = async (page: Page, name: string, theme: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.locator('.typing-row').screenshot({ path: `${SHOTS}/${name}-${theme}-row.png` }); await page.screenshot({ path: `${SHOTS}/${name}-${theme}-window.png` }) } }

test('status line: phrase clears after the tool, elapsed time after 10 s, "No update" after 60 s, calm for screen readers', async ({ page, theme }) => {
  await ask(page, 'status clock long', 'Bot 07')
  await expect.poll(() => line(page).innerText(), { timeout: 20_000 }).toMatch(/Reading your calendar|Thinking/)

  await test.step('item 4: the finished tool no longer names itself; the line falls back to Thinking', async () => {
    await expect(line(page)).toHaveText('Thinking', { timeout: 8000 })
  })
  const wrap = page.locator('.typing-row [role="status"]')
  await test.step('no clock in the first 10 s', async () => {
    await expect(line(page)).toHaveText('Thinking')
    await expect(wrap).toHaveCount(1)
  })
  await test.step('item 1: elapsed time after 10 s, in 5 s steps, hidden from screen readers', async () => {
    await skew(page, 40_000)
    await expect(line(page)).toHaveText(/^Thinking · (4|5)\d?s$/, { timeout: 8000 })
    await expect(line(page).locator('span[aria-hidden="true"]')).toHaveCount(1)
    expect(await wrap.getAttribute('aria-label')).toMatch(/: Thinking$/) // a tick announces nothing
    await shot(page, '1-elapsed', theme)
  })
  await test.step('item 2: 60 s without any activity says so, and is not called stalled or failed', async () => {
    await skew(page, 140_000) // far enough that a stray first-open setup entry between the two jumps cannot keep it under 60 s quiet
    await expect(line(page)).toHaveText(/^Thinking · 2m · No update for [12]m$/, { timeout: 8000 })
    expect(await wrap.getAttribute('aria-label')).toContain('No update for over a minute')
    expect((await line(page).innerText()).toLowerCase()).not.toMatch(/stall|fail|stuck|error/)
    await shot(page, '2-no-update', theme)
  })
  await test.step('light and dark: the text is readable against the page', async () => {
    const c = await line(page).evaluate((el) => { const cs = getComputedStyle(el); return { fill: cs.webkitTextFillColor, img: cs.backgroundImage } })
    expect(c.fill).toBe('rgba(0, 0, 0, 0)') // the shimmer band shows through (the existing look)
    expect(c.img).toContain('linear-gradient')
  })
})

test('reduced motion: the clock is plain muted text, nothing animates', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await ask(page, 'status clock long', 'Bot 08')
  await expect.poll(() => line(page).innerText(), { timeout: 20_000 }).toMatch(/Reading your calendar|Thinking/)
  await skew(page, 30_000)
  await expect(line(page)).toHaveText(/Thinking · \d+s$/, { timeout: 8000 })
  const running = await page.locator('.typing-row').evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').map((a) => (a as CSSAnimation).animationName))
  expect(running).toEqual([])
})

test('Dev mode: the wordless bean gets the same clock', async ({ page }) => {
  await page.evaluate(async () => { await (window as any).desktop.setDevMode(true) })
  await page.reload(); await page.locator('.rail').waitFor()
  await ask(page, 'status clock long', 'Bot 11')
  await expect(page.locator('.presence')).toBeVisible({ timeout: 20_000 })
  await skew(page, 40_000)
  const dev = page.locator('.presence .activity-line')
  await expect(dev).toHaveText(/^Working · (4|5)\d?s$/, { timeout: 8000 })
  expect(await dev.getAttribute('aria-label')).toBe('Working')
  await page.evaluate(async () => { await (window as any).desktop.setDevMode(false) })
})

test('item 3: server down says "Waiting for connection" and Stop does not pretend to work', async ({ page, env, theme }) => {
  page.removeAllListeners('console') // connection-refused console errors are expected
  await ask(page, 'status clock long', 'Bot 10')
  await expect.poll(() => line(page).innerText(), { timeout: 20_000 }).toMatch(/Reading your calendar|Thinking/)
  const stopBtn = page.locator('.typing-row .row-stop')
  await expect(stopBtn).toBeEnabled()
  const port = new URL(env.url).port
  const pids = execFileSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN']).toString().trim().split('\n')
  for (const p of pids) process.kill(Number(p))
  await expect(line(page)).toHaveText('Waiting for connection', { timeout: 15_000 })
  await expect(page.locator('.typing-row [role="status"]')).toHaveAttribute('aria-label', /Waiting for connection$/)
  await expect(stopBtn).toBeDisabled()
  await expect(stopBtn).toHaveAttribute('title', /connection/)
  expect(await page.locator('.typing-row').innerText()).not.toContain('Thinking')
  await shot(page, '3-offline', theme)
  const child = spawn('node', ['--import', 'tsx', 'src/main.ts'], {
    cwd: serverDir, stdio: 'ignore', detached: true,
    env: { ...process.env, PORT: port, BOATHOUSE_DATA_ROOT: join(env.root, 'data'), BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_FAKE_SCRIPT: env.fakeScript, BOATHOUSE_VOICE_MOCK: '1', ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake' },
  })
  child.unref()
  process.on('exit', () => { try { process.kill(-child.pid!) } catch { /* gone */ } }) // later specs in this worker keep using the new server
  await expect(page.locator('.app[data-offline]')).toHaveCount(0, { timeout: 40_000 })
  await expect(page.locator('.typing-row').getByText('Waiting for connection')).toHaveCount(0)
})
