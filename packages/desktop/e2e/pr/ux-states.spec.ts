import { spawn, execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '../fixtures'

const serverDir = join(dirname(fileURLToPath(import.meta.url)), '../../../server')
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

async function openAutonomy(page: import('@playwright/test').Page) {
  await page.keyboard.press(`${mod}+,`)
  await page.locator('.set-nav').getByRole('tab', { name: 'Autonomy', exact: true }).click()
}

test('U1: Settings > Autonomy > View activity opens Activity with Dev mode off', async ({ page }) => {
  await openAutonomy(page)
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Activity', exact: true })).toHaveCount(1) // listed in plain mode now; the link still opens it
  await page.getByRole('button', { name: 'View activity' }).click()
  await expect(page.getByRole('button', { name: 'View activity' })).toHaveCount(0) // left the Autonomy page
  await expect(page.getByRole('combobox', { name: 'Language' })).toHaveCount(0)
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'General', exact: true })).toHaveAttribute('aria-selected', 'false')
})

const ROW = { approvalId: 'ap1', agentId: 'a', botId: 'a', toolName: 'x', surface: 'host_shell', title: 'Run thing', summary: 'ls', createdAt: 1, href: '', inline: true, actionHash: 'h' }

test('U5: a recovered poll clears the Waiting error; Approve double-click sends one resolve', async ({ page }) => {
  // Stubbed in-page: a fulfilled route response is cross-origin from file:// and a real 5xx would log a console error the fixture treats as a fault.
  await page.evaluate((row) => {
    const w = window as unknown as { __fail?: boolean; __posts: number }; w.__posts = 0
    const orig = window.fetch.bind(window)
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } })
    window.fetch = async (i, init) => {
      const url = String(i instanceof Request ? i.url : i)
      if (url.endsWith('/api/approvals')) return w.__fail ? Promise.reject(new TypeError('offline')) : json([row])
      if (/\/api\/inbox\/.*\/action$/.test(url)) { w.__posts++; await new Promise((r) => setTimeout(r, 600)); return json({}) }
      return orig(i, init)
    }
  }, ROW)
  await openAutonomy(page)
  await expect(page.getByRole('button', { name: 'Approve' })).toBeVisible()
  await page.evaluate(() => { (window as unknown as { __fail?: boolean }).__fail = true })
  const banner = page.locator('.banner.error')
  await expect(banner).toBeVisible({ timeout: 8000 })
  await page.evaluate(() => { (window as unknown as { __fail?: boolean }).__fail = false })
  await expect(banner).toHaveCount(0, { timeout: 8000 }) // the next successful poll clears it
  await page.getByRole('button', { name: 'Approve' }).dblclick()
  await expect(page.getByRole('button', { name: 'Approve' })).toBeDisabled()
  await page.waitForTimeout(900)
  expect(await page.evaluate(() => (window as unknown as { __posts: number }).__posts)).toBe(1)
})

test('U3: "Reconnecting…" appears after the server drops and clears when it is back', async ({ page, env }) => {
  // Killing the server makes Chromium log connection-refused console errors: expected here.
  page.removeAllListeners('console')
  const port = new URL(env.url).port
  const pids = execFileSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN']).toString().trim().split('\n')
  for (const p of pids) process.kill(Number(p))
  const banner = page.getByText('Reconnecting…')
  await expect(banner).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('.app[data-offline]')).toHaveCount(1)
  const child = spawn('node', ['--import', 'tsx', 'src/main.ts'], {
    cwd: serverDir, stdio: 'ignore', detached: true,
    env: { ...process.env, PORT: port, BOATHOUSE_DATA_ROOT: join(env.root, 'data'), BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_FAKE_SCRIPT: env.fakeScript, BOATHOUSE_VOICE_MOCK: '1', ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake' },
  })
  child.unref()
  process.on('exit', () => { try { process.kill(-child.pid!) } catch { /* gone */ } }) // the fixture only knows the first server; later specs in this worker keep using the new one
  await expect(banner).toHaveCount(0, { timeout: 40_000 })
  await expect(page.locator('.app[data-offline]')).toHaveCount(0)
})
