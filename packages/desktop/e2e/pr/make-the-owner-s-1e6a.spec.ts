import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { expect, setMainSize, shownChat, test } from '../fixtures'
import { isMainUrl } from '../mainWindow'
import { spawnServer } from '../serverProc'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// A new install's look: Orchid, a wide chat column and replies a paragraph at a time, from the start screen on. The suite's own server is seeded with the older look, so this one runs its own: an empty data folder and an empty profile.
const here = dirname(fileURLToPath(import.meta.url))
const desktopDir = join(here, '../..'), serverDir = join(here, '../../../server')
const freePort = () => new Promise<number>((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)) }) })
const painted = (page: Page) => page.evaluate(() => { const r = document.documentElement; return { base: r.dataset.theme, id: r.dataset.themeId, col: r.style.getPropertyValue('--col-w') } })

async function newInstall(run: (o: { page: Page; app: ElectronApplication; settings(): Promise<Record<string, unknown>> }) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'boathouse-e2e-new-'))
  const data = join(root, 'data'); mkdirSync(data, { recursive: true })
  const port = await freePort(), url = `http://localhost:${port}`
  const env = { PORT: String(port), BOATHOUSE_DATA_ROOT: data, BOATHOUSE_FAKE_PROVIDER: '1', ANTHROPIC_API_KEY: '', CLAUDE_KEY: '', OPENAI_API_KEY: '', FIREWORKS_API_KEY: '', BRAVE_API_KEY: '' }
  const server = spawnServer(serverDir, { ...env, BOATHOUSE_E2E_CLEANUP: root })
  let app: ElectronApplication | undefined
  try {
    await expect.poll(() => fetch(`${url}/health`).then((r) => r.ok, () => false), { timeout: 45_000 }).toBe(true)
    const { token } = JSON.parse(readFileSync(join(data, 'server.json'), 'utf8')) as { token: string }
    const settings = async () => (await fetch(`${url}/api/settings`, { headers: { authorization: `Bearer ${token}` } })).json() as Promise<Record<string, unknown>>
    app = await electron.launch({ args: [desktopDir, `--user-data-dir=${join(root, 'user')}`], env: { ...process.env, ...env, BOATHOUSE_NO_DAEMON: '1', BOATHOUSE_E2E: '1' } })
    let page: Page | undefined
    await expect.poll(() => (page = app!.windows().find((p) => p.url() && p.url() !== 'about:blank' && isMainUrl(p.url()))) !== undefined, { timeout: 30_000 }).toBe(true)
    await run({ page: page!, app, settings })
  } finally {
    server.kill()
    await Promise.race([app?.close().catch(() => {}), new Promise((r) => setTimeout(r, 15_000))])
    rmSync(root, { recursive: true, force: true })
  }
}

test('a new install opens in Orchid from the start screen on, in light mode too, with a wide column and replies by paragraph', async ({ size, theme }) => {
  test.setTimeout(120_000)
  await newInstall(async ({ page, app, settings }) => {
    await setMainSize(app, page, size.width, size.height)
    const setup = page.getByRole('dialog', { name: 'Setup' })
    await expect(setup).toBeVisible({ timeout: 30_000 })
    expect(await settings()).toMatchObject({ theme: 'orchid-dark', themeLight: 'orchid', themeDark: 'orchid-dark', chatWidth: 'wide', responseStreaming: 'paragraph' })
    expect(await painted(page)).toEqual({ base: 'dark', id: 'orchid-dark', col: '1200px' })
    await page.waitForTimeout(500)
    await page.screenshot({ path: shotPath('default-look', `setup-first-${size.width}.png`) })

    // Nothing remembered, as on the very first launch: the start screen already has the theme.
    await page.addInitScript(() => {
      new MutationObserver((_, o) => {
        if (!document.querySelector('.splash-over')) return
        o.disconnect();
        (window as unknown as { __splash: unknown }).__splash = { id: document.documentElement.dataset.themeId ?? null, bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() }
      }).observe(document, { childList: true, subtree: true })
    })
    await page.evaluate(() => localStorage.clear())
    await page.reload()
    await expect(setup).toBeVisible({ timeout: 30_000 })
    expect(await page.evaluate(() => (window as unknown as { __splash: unknown }).__splash)).toEqual({ id: 'orchid-dark', bg: '#1f1a24' })

    // The Look row: both halves of Orchid are in use, and the default does not count as a choice made.
    const row = setup.locator('[data-section="look"]')
    await expect(row).toContainText('Orchid Dark')
    await expect(row.getByRole('img', { name: 'Done' })).toHaveCount(0)
    await row.getByRole('button', { name: 'Choose: Look' }).click()
    for (const name of ['Use Orchid Light for light mode', 'Use Orchid Dark for dark mode']) await expect(row.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true')
    await page.screenshot({ path: shotPath('default-look', `setup-look-dark-${size.width}.png`) })
    const mode = row.getByRole('radiogroup', { name: 'Mode' })
    await mode.getByRole('radio', { name: 'Light' }).click()
    await expect.poll(() => painted(page)).toEqual({ base: 'light', id: 'orchid', col: '1200px' })
    await page.waitForTimeout(500)
    await page.screenshot({ path: shotPath('default-look', `setup-look-light-${size.width}.png`) })
    if (theme !== 'light') await mode.getByRole('radio', { name: 'Dark' }).click()
    const want = theme === 'light' ? 'orchid' : 'orchid-dark'
    await expect.poll(async () => (await painted(page)).id).toBe(want)
    await row.getByRole('button', { name: 'Close: Look' }).click()
    await page.waitForTimeout(400)
    await page.screenshot({ path: shotPath('default-look', `setup-closed-${theme}-${size.width}.png`) })

    // On into the first chat (Esc leaves setup whether or not an agent is ready).
    await page.keyboard.press('Escape')
    await expect(setup).toHaveCount(0)
    await expect(shownChat(page).box).toBeVisible()
    await page.waitForTimeout(600)
    await page.screenshot({ path: shotPath('default-look', `first-chat-${theme}-${size.width}.png`) })

    await openSettingsPage(page, 'Appearance')
    await expect(page.locator('[data-setting="appearance.chat-width"]').getByRole('radio', { name: 'Wide' })).toBeChecked()
    await page.screenshot({ path: shotPath('default-look', `appearance-${theme}-${size.width}.png`) })
    await openSettingsPage(page, 'Chat')
    await expect(page.locator('[data-setting="chat.response-streaming"]').getByRole('radio', { name: 'By paragraph' })).toBeChecked()
  })
})
