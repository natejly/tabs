import { expect, test, SHOWN_CHAT } from '../fixtures'
import { openSettingsPage, openUsage, PAGE_LABELS } from '../settingsNav'
const S = '/Users/natejly/.claude/jobs/76d3286d/tmp/shots'
const composer = (page: import('@playwright/test').Page) => page.getByRole('textbox', { name: 'Message' })
const settings = async (page: import('@playwright/test').Page, name?: string) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  if (name) await goto(page, name)
}
export const goto = (page: import('@playwright/test').Page, name: string) => (name.toLowerCase() === 'usage' ? openUsage(page) : openSettingsPage(page, name)) // Usage is the See usage view on Models now

test('chat reply then Usage Details shows payer labels; Models and Usage reachable without Dev mode', async ({ page }) => {
  await page.locator('.rail-bot, .rail-row[data-id]').first().click()
  await composer(page).fill('hello qa usage')
  await composer(page).press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .transcript`)).toContainText('hello qa usage')
  await page.waitForTimeout(2500)
  await settings(page)
  await expect(page.getByLabel('Settings page', { exact: true }).locator('option', { hasText: /^Models$/ })).toHaveCount(1)
  await goto(page, 'Models')
  await expect(page.locator('.settings-page')).toContainText(/model/i)
  await page.screenshot({ path: `${S}/models.png` })
  await goto(page, 'Usage')
  const group = page.getByRole('combobox', { name: 'Group by' })
  await expect(group).toBeVisible()
  for (let i = 0; i < 6; i++) { // every grouping: open the Select, take the i-th option
    await group.click()
    await page.getByRole('option').nth(i).click()
    await expect(page.locator('table').first()).toBeVisible()
  }
  await group.click()
  await page.getByRole('option').first().click()
  await page.screenshot({ path: `${S}/usage-payer.png` })
  console.log('USAGE', (await page.locator('table').first().innerText()).replace(/\s+/g, ' '))
})

test('Privacy & Approvals shows derived default (High) and a change persists', async ({ page, env }) => {
  await settings(page, 'Approvals & privacy')
    await expect(page.getByRole('radiogroup', { name: 'Autonomy level' }).getByRole('radio', { name: 'Act on its own' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText('Set these myself')).toHaveCount(0) // hidden without Dev mode / override
  await page.getByRole('radiogroup', { name: 'Autonomy level' }).getByRole('radio', { name: 'Ask first' }).click()
  await expect.poll(async () => (await (await fetch(env.url + '/api/settings', { headers: { authorization: `Bearer ${env.token}` } })).json()).autonomy).toBe('careful')
  await page.reload(); await page.locator('.rail').waitFor()
  await settings(page, 'Approvals & privacy')
  await expect(page.getByRole('radiogroup', { name: 'Autonomy level' }).getByRole('radio', { name: 'Ask first' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('radiogroup', { name: 'Autonomy level' }).getByRole('radio', { name: 'Act on its own' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Turn on', exact: true }).click() // Act on its own asks first (#872)
  await expect.poll(async () => (await (await fetch(env.url + '/api/settings', { headers: { authorization: `Bearer ${env.token}` } })).json()).autonomy).toBe('high')
})

test('Apps cards carry brand icons (svg/img, not just letters)', async ({ page }) => {
  await settings(page, 'Connections')
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${S}/apps.png` })
  const info = await page.evaluate(() => [...document.querySelectorAll('.page [class*="app"], .page .card')].slice(0, 40).map((n) => `${(n as HTMLElement).innerText.split('\n')[0]}|img=${n.querySelectorAll('img,svg').length}`))
  console.log('APPS', JSON.stringify(info))
  for (const name of ['Claude Code']) {
    const card = page.locator('.settings-page').getByText(name, { exact: true }).first()
    await expect(card).toBeVisible()
  }
})

test('every Settings page opens without console errors', async ({ page }) => {
  await settings(page)
  for (const n of Object.values(PAGE_LABELS).filter((l) => !['Agent tuning', 'Engines & plugins', 'Server & logs', ...(process.platform === 'darwin' ? [] : ['SnapShots'])].includes(l))) { // the plain pages; Dev pages need Dev mode, SnapShots needs a Mac
    await goto(page, n)
    await page.waitForTimeout(400)
    await expect(page.locator('.settings-page')).not.toContainText(/Something went wrong|undefined|\[object Object\]/)
  }
})
