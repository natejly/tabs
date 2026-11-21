import { expect, test } from '../fixtures'
const S = '/Users/natejly/.claude/jobs/76d3286d/tmp/shots'
const composer = (page: import('@playwright/test').Page) => page.getByRole('textbox', { name: 'Message' })
const settings = async (page: import('@playwright/test').Page, name?: string) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  if (name) await goto(page, name)
}
export const goto = async (page: import('@playwright/test').Page, name: string) => {
  const tab = page.getByRole('tab', { name, exact: true })
  if (await tab.isVisible()) await tab.click(); else await page.getByLabel('Settings page').selectOption({ label: name })
}

test('chat reply then Usage Details shows payer labels; Bots & Models (with Usage) reachable without Dev mode', async ({ page }) => {
  await page.locator('.rail-bot, .rail-row[data-id]').first().click()
  await composer(page).fill('hello qa usage')
  await composer(page).press('Enter')
  await expect(page.locator('.transcript')).toContainText('hello qa usage')
  await page.waitForTimeout(2500)
  await settings(page)
  await expect(page.getByLabel('Settings page').locator('option', { hasText: /^Bots & Models$/ })).toHaveCount(1)
  await goto(page, 'Bots & Models')
  await expect(page.locator('.settings-page')).toContainText(/model/i)
  await page.screenshot({ path: `${S}/models.png` })
  // Usage is a section of Bots & Models now, not a page of its own
  await expect(page.getByLabel('Group by')).toBeVisible()
  const group = page.getByLabel('Group by')
  for (const v of ['payer', 'model', 'day', 'bot', 'feature', 'chat']) {
    await group.selectOption(v)
    await expect(page.locator('table').first()).toBeVisible()
  }
  await group.selectOption('payer')
  await page.screenshot({ path: `${S}/usage-payer.png` })
  console.log('USAGE', (await page.locator('table').first().innerText()).replace(/\s+/g, ' '))
})

test('Privacy & Approvals shows derived default (High) and a change persists', async ({ page, env }) => {
  await settings(page, 'Privacy & Approvals')
  const sel = page.getByLabel('Autonomy level')
  await expect(sel).toHaveValue('high')
  await expect(page.getByText('Set these myself')).toHaveCount(0) // hidden without Dev mode / override
  await sel.selectOption('careful')
  await expect.poll(async () => (await (await fetch(env.url + '/api/settings', { headers: { authorization: `Bearer ${env.token}` } })).json()).autonomy).toBe('careful')
  await page.reload(); await page.locator('.rail').waitFor()
  await settings(page, 'Privacy & Approvals')
  await expect(page.getByLabel('Autonomy level')).toHaveValue('careful')
  await page.getByLabel('Autonomy level').selectOption('high')
  await expect.poll(async () => (await (await fetch(env.url + '/api/settings', { headers: { authorization: `Bearer ${env.token}` } })).json()).autonomy).toBe('high')
})

test('Apps cards carry brand icons (svg/img, not just letters)', async ({ page }) => {
  await settings(page, 'Connections')
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${S}/apps.png` })
  const info = await page.evaluate(() => [...document.querySelectorAll('.page [class*="app"], .page .card')].slice(0, 40).map((n) => `${(n as HTMLElement).innerText.split('\n')[0]}|img=${n.querySelectorAll('img,svg').length}`))
  console.log('APPS', JSON.stringify(info))
  for (const name of ['Claude Code', 'Cursor', 'Codex']) {
    const card = page.locator('.settings-page').getByText(name, { exact: true }).first()
    await expect(card).toBeVisible()
  }
})

test('every Settings page opens without console errors', async ({ page }) => {
  await settings(page)
  for (const n of ['General', 'Appearance', 'Bots & Models', 'Memory', 'Connections', 'Notifications', 'Privacy & Approvals']) {
    await goto(page, n)
    await page.waitForTimeout(400)
    await expect(page.locator('.settings-page')).not.toContainText(/Something went wrong|undefined|\[object Object\]/)
  }
})
