import { execFileSync } from 'node:child_process'
import { spawnServer } from '../serverProc'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, SHOWN_CHAT } from '../fixtures'
import { enableDevMode, openSettingsPage } from '../settingsNav'

const serverDir = join(dirname(fileURLToPath(import.meta.url)), '../../../server')
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

async function openAutonomy(page: import('@playwright/test').Page) {
  await page.keyboard.press(`${mod}+,`)
  await openSettingsPage(page, 'Approvals & privacy')
}

test('U1: Activity is a Dev-mode section of Settings > Privacy & Approvals (no page of its own, no link to leave for)', async ({ page }) => {
  await openAutonomy(page)
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Activity', exact: true })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Bot messages' })).toHaveCount(0) // Activity shows in Dev mode only (3d5b63c60)
  await enableDevMode(page)
  await openSettingsPage(page, 'Approvals & privacy')
  await expect(page.getByRole('region', { name: 'Bot messages' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'View activity' })).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Language' })).toHaveCount(0)
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'General', exact: true })).toHaveAttribute('aria-selected', 'false')
})

// The Autonomy page's own Waiting list and its 3s poll were removed in 149416b9, so the "recovered poll clears the error" check went with it; the double-click guard lives on the approval card in the Bot's chat (the Inbox is gone).
test('U5: approval card Approve double-click sends one resolve', async ({ page, env }) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = (method: string, path: string, body?: unknown) =>
    fetch(env.url + path, { method, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
      if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
      return r.json() as Promise<any>
    })
  const before = readFileSync(env.fakeScript, 'utf8')
  const settings = await call('GET', '/api/settings')
  try {
    // A real waiting approval: every surface asks, and the fake model asks to write a file.
    writeFileSync(env.fakeScript, JSON.stringify({ u5: { match: 'u5 write', tool: 'box_write_file', input: { path: 'u5.txt', content: 'hi' } }, ...JSON.parse(before) }, null, 2))
    await call('PUT', '/api/settings', { ...settings, autonomyOverride: true, assistant: { ...settings.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(settings.approvalModes).map((k) => [k, 'needs-approval'])) })
    await page.keyboard.press(`${mod}+k`) // open anything: ⌘N became ⌘K (#1231)
    await page.locator('.palette input').fill('Bot 14')
    await page.keyboard.press('Enter')
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('u5 write')
    await box.press('Enter')
    await expect(page.locator(`${SHOWN_CHAT} .approval.pending`)).toBeVisible({ timeout: 20_000 })
    // Count resolves in-page and hold each one so a second click would land while the first is in flight.
    await page.evaluate(() => {
      const w = window as unknown as { __posts: number }; w.__posts = 0
      const orig = window.fetch.bind(window)
      window.fetch = async (i, init) => {
        if (/\/api\/approvals\/.*\/resolve$/.test(String(i instanceof Request ? i.url : i))) { w.__posts++; await new Promise((r) => setTimeout(r, 600)) }
        return orig(i, init)
      }
    })
    const approve = page.locator(`${SHOWN_CHAT} .approval.pending`).getByRole('button', { name: /^Approve/ }).first()
    await expect(approve).toBeVisible()
    await approve.dblclick()
    await expect(approve).toBeDisabled()
    await page.waitForTimeout(900)
    expect(await page.evaluate(() => (window as unknown as { __posts: number }).__posts)).toBe(1)
  } finally {
    writeFileSync(env.fakeScript, before)
    await call('POST', '/api/approvals/deny-all').catch(() => {})
    await call('PUT', '/api/settings', settings).catch(() => {})
  }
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
  const child = spawnServer(serverDir, { PORT: port, BOATHOUSE_DATA_ROOT: join(env.root, 'data'), BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_FAKE_SCRIPT: env.fakeScript, ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake' }, { detached: true })
  child.unref()
  process.on('exit', () => { try { process.kill(-child.pid!) } catch { /* gone */ } }) // the fixture only knows the first server; later specs in this worker keep using the new one
  await expect(banner).toHaveCount(0, { timeout: 40_000 })
  await expect(page.locator('.app[data-offline]')).toHaveCount(0)
})
