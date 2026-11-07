import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

const PLAIN = ['General', 'Autonomy', 'Appearance', 'Apps', 'Devices', 'Voice', 'Routines', 'Models', 'Usage', 'Health', 'Memory', 'Activity']
const DEV = ['Computer', 'Context', 'Limits', 'Loop log', 'Raw health']

const openSettings = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true }).click()
const tab = (page: Page, name: string) => page.locator('.set-nav').getByRole('tab', { name, exact: true }).click()
const setDev = async (page: Page, on: boolean) => {
  await page.evaluate((v) => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(v), on)
  await page.reload()
  await page.locator('.rail').waitFor()
}
const palette = async (page: Page, q: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(q)
}
const halted = async (env: { url: string; token: string }) =>
  ((await (await fetch(`${env.url}/api/settings`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { halted?: boolean }).halted === true

test('plain tabs are the task order, Dev adds its group, and one Health tab exists', async ({ page }) => {
  await openSettings(page)
  const names = () => page.locator('.set-nav [role=tab]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  expect(await names()).toEqual(PLAIN)
  await setDev(page, true)
  await openSettings(page)
  expect(await names()).toEqual([...PLAIN, ...DEV])
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Health', exact: true })).toHaveCount(1)
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Raw health', exact: true })).toHaveCount(1)
  // Dev mode adds detail: Health links to Raw health, which still has the 24 h counters.
  await tab(page, 'Health')
  await page.getByRole('button', { name: 'Open Raw health' }).click()
  await expect(page.getByRole('region', { name: 'Raw health' })).toBeVisible()
  await expect(page.getByText('Crashes (24 h)')).toBeVisible()
  await setDev(page, false)
})

test('General keeps only notifications, timezone, logins, Dev mode and setup', async ({ page }) => {
  await openSettings(page)
  await expect(page.getByRole('switch', { name: 'Notifications' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Timezone' })).toBeVisible()
  await expect(page.locator('section[aria-label="Logins"]')).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Dev mode' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Set up again' })).toBeVisible()
  for (const n of ['Morning note', 'Proactive check-ins', 'Flag overlapping calendar events', 'Quick checks', 'Quick check model', 'Save long replies as files', 'Incoming webhooks', 'Local execution', 'Dictate anywhere', 'Instant commands']) {
    await expect(page.getByLabel(n, { exact: true }), n).toHaveCount(0)
  }
  await expect(page.getByRole('button', { name: 'Stop all' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Voice', exact: true })).toHaveCount(0)
})

test('Routines: morning note, check-ins, overlap flag, run now and each Bot schedule', async ({ page, env }) => {
  await openSettings(page)
  await tab(page, 'Routines')
  await expect(page.getByLabel('Morning note')).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Proactive check-ins' })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Flag overlapping calendar events' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Run now' })).toBeVisible() // no longer Dev mode only
  await page.getByRole('button', { name: "Edit Bot 01's schedule" }).click()
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByRole('tab', { name: 'Proactivity' })).toHaveAttribute('aria-selected', 'true')
  await expect(dlg.getByRole('switch', { name: 'Heartbeat' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // A routine that Stop all paused says so on its row.
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const made = await fetch(`${env.url}/api/routines`, { method: 'POST', headers, body: JSON.stringify({ agentId: env.throwaway, name: 'Paused by halt check', prompt: 'hello', trigger: { kind: 'cron', cron: '0 9 * * *' } }) })
  expect(made.ok, await made.clone().text()).toBe(true)
  await fetch(`${env.url}/api/stop-all`, { method: 'POST', headers })
  await page.reload()
  await page.locator('.rail').waitFor()
  await openSettings(page)
  await tab(page, 'Routines')
  await expect(page.locator('li', { hasText: 'Paused by halt check' }).getByText('Paused by Stop all')).toBeVisible()
  await fetch(`${env.url}/api/resume`, { method: 'POST', headers, body: JSON.stringify({ resumeHaltPaused: true }) })
})

test('Voice page holds voice, dictation, instant commands and the notch; engines are Dev only', async ({ page }) => {
  await openSettings(page)
  await tab(page, 'Voice')
  const voice = page.getByRole('region', { name: 'Voice', exact: true })
  await expect(voice).toBeVisible()
  await expect(voice.getByRole('switch', { name: 'Dictate anywhere' })).toBeVisible()
  await expect(voice.getByRole('switch', { name: 'Instant commands' })).toBeVisible()
  await expect(page.getByLabel('Dictation')).toHaveCount(0)
  if (await page.getByRole('region', { name: 'Notch', exact: true }).count()) await expect(page.getByRole('region', { name: 'Notch', exact: true })).toBeVisible()
  await setDev(page, true)
  await openSettings(page)
  await tab(page, 'Voice')
  await expect(page.getByRole('region', { name: 'Voice engines', exact: true })).toBeVisible()
  await setDev(page, false)
})

test('Models: defaults, per-Bot table, quick checks with picker, long replies, providers, all in plain mode', async ({ page }) => {
  await openSettings(page)
  await tab(page, 'Models')
  const heads = await page.locator('.settings-page h2.sec-title').allTextContents()
  expect(heads).toEqual(['Defaults', 'Per Bot', 'Quick checks', 'Replies', 'Providers'])
  await expect(page.getByRole('switch', { name: 'Live activity line' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Bot 01 model' })).toBeVisible()
  const pick = await page.getByRole('combobox', { name: 'Default model', exact: true }).boundingBox()
  const card = await page.getByRole('region', { name: 'Defaults', exact: true }).boundingBox()
  expect(pick!.x + pick!.width, 'Default model picker stays inside its card').toBeLessThanOrEqual(card!.x + card!.width)
  await expect(page.getByText('These Bots use their own model')).toHaveCount(0)
  await expect(page.getByRole('switch', { name: 'Quick checks' })).toBeVisible()
  await expect(page.getByLabel('Quick check model')).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Save long replies as files' })).toBeVisible()
  await expect(page.getByLabel('Local backend')).toHaveCount(0) // stays Dev
})

test('Health: setup, Stop all, Local execution and webhooks; settings:system opens Health', async ({ page, env }) => {
  await env.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!
    win.webContents.send('desktop:navigate', 'settings:system')
  })
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Health', exact: true })).toHaveAttribute('aria-selected', 'true')
  const health = page.getByRole('region', { name: 'Health', exact: true })
  await expect(health.getByRole('button', { name: 'Stop all' })).toBeVisible()
  await expect(health.getByRole('combobox', { name: 'Local execution' })).toBeVisible()
  await expect(health.getByRole('switch', { name: 'Incoming webhooks' })).toBeVisible()
  await expect(health.getByText('Container runtime', { exact: true })).toBeVisible()
  // Phone access Off / not installed / not connected is gray, not a red failure.
  const phone = health.locator('.field', { hasText: 'Phone access' }).first()
  await expect(phone).toBeVisible()
  await expect(phone).not.toContainText('Checking')
  const line = (await phone.textContent()) ?? ''
  if (/Off|not installed|not connected/.test(line)) {
    await expect(phone.locator('.dot')).toHaveClass(/idle/)
    await expect(phone.locator('.dot.bad')).toHaveCount(0)
  }
  // Nothing set up is not a fault: the image row waits gray, never red.
  await expect(health.locator('.field', { hasText: 'Bot computer image' }).locator('.dot.bad')).toHaveCount(0)
  // Local execution keeps its confirm flow: Always allow stays disabled until "I understand".
  await health.getByRole('combobox', { name: 'Local execution' }).selectOption('always')
  await expect(page.getByRole('button', { name: 'Always allow' })).toBeDisabled()
  await page.getByRole('button', { name: 'Cancel' }).click()
})

test('Autonomy: Always ask, Exceptions with Skip permissions by Bot (turn off only)', async ({ page, env }) => {
  await openSettings(page)
  await tab(page, 'Autonomy')
  const heads = await page.locator('.settings-page h2.sec-title').allTextContents()
  expect(heads).toEqual(['Autonomy', 'Needs your OK', 'Always ask me before', 'Standing rules', 'Exceptions', 'Interrupted work', 'Activity'])
  const ex = page.getByRole('region', { name: 'Exceptions', exact: true })
  await expect(ex.getByText('Skip permissions by Bot')).toBeVisible()
  await expect(ex.getByText('None.')).toBeVisible()
  await expect(ex.getByRole('button', { name: /Turn on/ })).toHaveCount(0)
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const r = await fetch(`${env.url}/api/agents/${env.throwaway}`, { method: 'PATCH', headers, body: JSON.stringify({ skipPermissions: true }) })
  expect(r.ok, await r.clone().text()).toBe(true)
  await page.reload()
  await page.locator('.rail').waitFor()
  await openSettings(page)
  await tab(page, 'Autonomy')
  await page.getByRole('button', { name: 'Turn off skip permissions for Throwaway' }).click()
  await expect(ex.getByText('None.')).toBeVisible()
  const agents = (await (await fetch(`${env.url}/api/agents`, { headers })).json()) as { id: string; skipPermissions?: boolean }[]
  expect(agents.find((a) => a.id === env.throwaway)?.skipPermissions).toBeFalsy()
})

test('plain mode shows your own controls: appearance extras, by-Bot usage, helper text', async ({ page }) => {
  await openSettings(page)
  await tab(page, 'Appearance')
  for (const n of ['Corner radius', 'Chat width', 'Message bubbles']) await expect(page.getByLabel(n, { exact: true })).toBeVisible()
  await tab(page, 'Models')
  await expect(page.getByText('Used by every Bot that has no model of its own.')).toBeVisible()
  await tab(page, 'Usage')
  await expect(page.getByRole('columnheader', { name: 'Bot' }).first()).toBeVisible()
})

test('palette: Memory lands on the lists, Voice lands on Voice, Stop all and Resume work', async ({ page, env }) => {
  await palette(page, 'memory')
  await page.getByRole('option', { name: 'Memory', exact: true }).click()
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Memory', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.settings-page').getByLabel('Bot', { exact: true })).toBeVisible()
  // Dev adds the search-model status, after the Bot select.
  await setDev(page, true)
  await openSettings(page)
  await tab(page, 'Memory')
  const order = await page.locator('.settings-page').evaluate((root) => {
    const sel = root.querySelector('select')!
    const status = [...root.querySelectorAll('.hint, .field, .set-row')].find((e) => /search model|Search model/.test(e.textContent ?? ''))
    return status ? Boolean(sel.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING) : true
  })
  expect(order).toBe(true)
  await setDev(page, false)

  await palette(page, 'voice')
  await page.getByRole('option', { name: 'Voice', exact: true }).click()
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Voice', exact: true })).toHaveAttribute('aria-selected', 'true')

  expect(await halted(env)).toBe(false)
  await palette(page, 'stop all')
  await page.getByRole('option', { name: 'Stop all', exact: true }).click()
  await expect.poll(() => halted(env)).toBe(true)
  await palette(page, 'resume')
  await page.getByRole('option', { name: 'Resume', exact: true }).click()
  const confirm = page.getByRole('dialog').getByRole('button', { name: /^Resume \d+ routine/ })
  if (await confirm.isVisible({ timeout: 1500 }).catch(() => false)) await confirm.click()
  await expect.poll(() => halted(env)).toBe(false)
})

test('cheat sheet lists Stop all; the composer Model picker is visible in plain mode', async ({ page }) => {
  await palette(page, 'keyboard shortcuts')
  await page.getByRole('option', { name: 'Keyboard shortcuts', exact: true }).click()
  await expect(page.locator('.cheat-row', { hasText: 'Stop all' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('.rail-bot').first().click()
  await expect(page.locator('.composer-model')).toBeVisible()
})

test('screenshots of the task pages in plain mode', async ({ page }) => {
  test.setTimeout(120_000)
  const dir = join(import.meta.dirname, '..', 'artifacts', 'settings-by-task')
  mkdirSync(dir, { recursive: true })
  await openSettings(page)
  for (const n of ['General', 'Autonomy', 'Appearance', 'Apps', 'Devices', 'Voice', 'Routines', 'Models', 'Usage', 'Health', 'Memory']) {
    await tab(page, n)
    await page.waitForTimeout(600)
    await page.screenshot({ path: join(dir, `${n.toLowerCase()}.png`) })
  }
})
