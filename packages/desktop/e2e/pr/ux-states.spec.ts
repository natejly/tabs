import { spawn, execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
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

// The Autonomy page's own Waiting list and its 3s poll were removed in 149416b9 (approvals live in Inbox now), so the "recovered poll clears the error" check went with it; the double-click guard moved to the Inbox row.
test('U5: Inbox Approve double-click sends one resolve', async ({ page, env }) => {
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
    await page.keyboard.press(`${mod}+k`)
    await page.locator('.palette input').fill('Bot 14')
    await page.keyboard.press('Enter')
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('u5 write')
    await box.press('Enter')
    await expect(page.locator('.approval.pending')).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: /^Inbox/ }).click()
    // Count resolves in-page and hold each one so a second click would land while the first is in flight.
    await page.evaluate(() => {
      const w = window as unknown as { __posts: number }; w.__posts = 0
      const orig = window.fetch.bind(window)
      window.fetch = async (i, init) => {
        if (/\/api\/inbox\/.*\/action$/.test(String(i instanceof Request ? i.url : i))) { w.__posts++; await new Promise((r) => setTimeout(r, 600)) }
        return orig(i, init)
      }
    })
    const approve = page.locator('.inbox-row').getByRole('button', { name: 'Approve', exact: true })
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
  const child = spawn('node', ['--import', 'tsx', 'src/main.ts'], {
    cwd: serverDir, stdio: 'ignore', detached: true,
    env: { ...process.env, PORT: port, BOATHOUSE_DATA_ROOT: join(env.root, 'data'), BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_FAKE_SCRIPT: env.fakeScript, BOATHOUSE_VOICE_MOCK: '1', ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake' },
  })
  child.unref()
  process.on('exit', () => { try { process.kill(-child.pid!) } catch { /* gone */ } }) // the fixture only knows the first server; later specs in this worker keep using the new one
  await expect(banner).toHaveCount(0, { timeout: 40_000 })
  await expect(page.locator('.app[data-offline]')).toHaveCount(0)
})
