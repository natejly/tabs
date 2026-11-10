import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ChildProcess } from 'node:child_process'
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test'
import { spawnServer } from '../serverProc'

// The side panel's Mac-parity working UI: the real extension (a temp copy, temp Chromium profile) against a throwaway server on the fake provider.
const SRC = fileURLToPath(new URL('../../../../clients/browser-extension/', import.meta.url))
const SERVER = fileURLToPath(new URL('../../../server', import.meta.url))
const SHOTS = process.env.PANEL_SHOTS // optional dir for the dark/light screenshots
const TODOS = { todos: [{ id: 's1', content: 'write the intro', status: 'completed' }, { id: 's2', content: 'write the outro', status: 'completed' }] }
// todo_write succeeds offline (a finished step: no row); calendar_list fails offline (a failed step: its row stays).
const ENTRIES = { 'panel-hold': { match: 'panel hold', tool: 'todo_write', input: TODOS, holdMs: 7000 }, 'panel-long': { match: 'panel long', tool: 'todo_write', input: TODOS, holdMs: 40_000 }, 'panel-fail': { match: 'panel fail', tool: 'calendar_list', input: {} } }

async function freePort(): Promise<number> {
  for (let i = 0; i < 200; i++) {
    const port = 48000 + Math.floor(Math.random() * 990)
    if (await new Promise<boolean>((r) => { const s = createServer().once('error', () => r(false)).listen(port, '127.0.0.1', () => s.close(() => r(true))) })) return port
  }
  throw new Error('no free port')
}

test.describe.serial('side panel working UI (headless Chromium, throwaway server)', () => {
  let tmp = '', server: ChildProcess | undefined, ctx: BrowserContext | undefined, page: Page, url = '', token = ''

  test.beforeAll(async ({}, info) => {
    test.skip(info.project.name !== 'small-light', 'one run is enough: the extension does not depend on the Electron size/theme projects')
    tmp = mkdtempSync(join(tmpdir(), 'bh-panel-ui-'))
    const port = await freePort()
    url = `http://localhost:${port}`
    mkdirSync(join(tmp, 'home'))
    writeFileSync(join(tmp, 'script.json'), JSON.stringify(ENTRIES))
    server = spawnServer(SERVER, { PORT: String(port), HOME: join(tmp, 'home'), BOATHOUSE_DATA_ROOT: join(tmp, 'data'), BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_FAKE_SCRIPT: join(tmp, 'script.json'), ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake' })
    for (let i = 0; ; i++) {
      if (i > 60) throw new Error('server did not start')
      try { if ((await fetch(`${url}/health`)).ok) break } catch { /* not yet */ }
      await new Promise((r) => setTimeout(r, 500))
    }
    token = JSON.parse(readFileSync(join(tmp, 'data', 'server.json'), 'utf8')).token
    const call = (method: string, path: string, body?: unknown) => fetch(url + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    await call('POST', '/api/onboarding/complete')
    const ext = join(tmp, 'ext')
    cpSync(SRC, ext, { recursive: true })
    for (const f of readdirSync(ext).filter((n) => n.endsWith('.js'))) writeFileSync(join(ext, f), readFileSync(join(ext, f), 'utf8').replaceAll('http://localhost:4000', url)) // the extension's default server
    const cached = process.env.BH_CHROMIUM ?? process.env.PW_CHROMIUM // a cached build when the installed Playwright wants another revision
    try {
      ctx = await chromium.launchPersistentContext(join(tmp, 'profile'), { headless: false, ...(cached ? { executablePath: cached } : { channel: 'chromium' }), args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-first-run'], ignoreDefaultArgs: ['--disable-extensions'], viewport: { width: 360, height: 720 } })
    } catch (e) { test.skip(true, 'Chromium with extension support is not available here: ' + String(e).split('\n')[0]) }
    const sw = ctx!.serviceWorkers()[0] ?? (await ctx!.waitForEvent('serviceworker', { timeout: 15_000 }))
    page = await ctx!.newPage()
    await page.goto(`chrome-extension://${new URL(sw.url()).host}/sidepanel.html`)
    await page.locator('#bots li button').first().click() // pairs on first load, then opens the first Bot
    await expect(page.locator('#chatPane')).toBeVisible()
  })
  test.afterAll(async () => {
    await ctx?.close().catch(() => {})
    server?.kill()
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  })

  const send = async (text: string) => { await page.locator('#text').fill(text); await page.locator('#text').press('Enter') }
  const setTheme = async (theme: 'dark' | 'light') => {
    const cur = await (await fetch(`${url}/api/settings`, { headers: { authorization: `Bearer ${token}` } })).json()
    await fetch(`${url}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ ...cur, theme }) })
    await expect.poll(() => page.evaluate(() => document.documentElement.style.colorScheme)).toBe(theme) // the settings frame lands live
  }

  test('a held tool step shows one shimmering status line and no tool note, in both themes; it is gone when the turn ends', async () => {
    await send('panel hold please')
    const line = page.locator('#working .activity-line.shimmer')
    await expect(line).toBeVisible({ timeout: 15_000 })
    await expect(line.locator('.lbl')).not.toHaveText('')
    await expect(page.locator('#working .ava-mini svg')).toBeVisible()
    await expect(page.locator('#working')).toHaveCount(1)
    await expect(page.locator('#thread .note')).toHaveCount(0) // no per-tool grey rows, no static "Thinking…"
    await expect(page.locator('#presence')).not.toHaveText('') // header word came from the stream
    for (const theme of ['dark', 'light'] as const) {
      await setTheme(theme)
      await expect(line).toBeVisible()
      if (SHOTS) { await page.waitForTimeout(600) // let the label's flip-in settle
        mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `panel-working-${theme}.png`) }) }
    }
    const motion = await line.evaluate((el) => getComputedStyle(el).animationName)
    expect(motion).toContain('shimmer-text')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    expect(await line.evaluate((el) => getComputedStyle(el).animationName)).toBe('none')
    expect(await page.locator('#working .ava-mini').evaluate((el) => getComputedStyle(el).animationName)).toBe('none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(page.locator('.msg.agent').last()).toContainText('Done.', { timeout: 20_000 })
    await expect(page.locator('#working')).toBeHidden()
    await expect(page.locator('#thread .note')).toHaveCount(0)
  })

  test('a failed step stays visible as a row', async () => {
    await send('panel fail please')
    await expect(page.locator('#thread .note.error')).toHaveText("Couldn't finish: Read your calendar", { timeout: 20_000 })
    await expect(page.locator('#working')).toBeHidden({ timeout: 20_000 })
  })

  test('typing dots show while reply text streams (no pulsing dot), and clear when the turn ends', async () => {
    await send('stream ' + Array.from({ length: 90 }, (_, i) => `word${i}`).join(' '))
    const dots = page.locator('#working .typing-bubble i')
    await expect(dots).toHaveCount(3, { timeout: 15_000 })
    await expect(page.locator('#working .activity-line')).toHaveCount(0)
    await expect(page.locator('.msg.agent.streaming').last()).toBeVisible()
    expect(await page.locator('#working .typing-bubble i').nth(1).evaluate((el) => getComputedStyle(el).animationDelay)).toBe('0.15s')
    await expect(page.locator('#working')).toBeHidden({ timeout: 20_000 })
    await expect(page.locator('.msg.agent.streaming')).toHaveCount(0)
  })

  test('with the stream down mid-turn the status line reads Waiting for connection', async () => {
    await send('panel long please')
    await expect(page.locator('#working .activity-line.shimmer')).toBeVisible({ timeout: 15_000 })
    await ctx!.route('**/events?*', (r) => r.abort()) // an open stream survives offline emulation, so reopen the panel with the stream refused
    await page.reload()
    await expect(page.locator('#working .activity-line.status-offline')).toHaveText('Waiting for connection', { timeout: 20_000 })
    expect(await page.locator('#working .activity-line').evaluate((el) => getComputedStyle(el).animationName)).toBe('none') // static, not work in progress
    await ctx!.unroute('**/events?*')
  })
})
