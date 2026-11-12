import { expect, test } from '../fixtures'

type Env = { url: string; token: string }
const flags = async (env: Env) => {
  const r = await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })
  const a = ((await r.json()) as any[]).find((x) => x.name === 'Bot 01')
  return [!!a.planMode, !!a.skipPermissions, !!a.autoMode]
}

const confirmSkip = (page: import('@playwright/test').Page) => page.getByRole('dialog', { name: 'Skip permissions?' }).getByRole('button', { name: 'Turn on' }).click()

test.beforeEach(async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
})

test('/auto turns Auto on; Shift+Tab cycles Auto -> Plan -> Skip -> Normal -> Auto with exclusive flags', async ({ page, env }) => {
  const box = page.locator('.composer textarea')
  const label = page.locator('.composer-meta .mode-label')
  await box.fill('/auto')
  await box.press('Enter')
  await expect(label).toHaveText('Auto')
  expect(await flags(env)).toEqual([false, false, true])
  const s = await label.evaluate((e) => { const c = getComputedStyle(e); return [c.boxShadow, c.textShadow, c.animationName] })
  expect(s).toEqual(['none', 'none', 'none'])
  await box.click()
  await box.press('Shift+Tab'); await expect(label).toHaveText('Plan')
  expect(await flags(env)).toEqual([true, false, false])
  await box.press('Shift+Tab'); await confirmSkip(page); await expect(label).toHaveText('Skip permissions')
  expect(await flags(env)).toEqual([false, true, false])
  await box.press('Shift+Tab'); await expect(label).toHaveText('Ask')
  expect(await flags(env)).toEqual([false, false, false])
  await box.press('Shift+Tab'); await expect(label).toHaveText('Auto')
  expect(await flags(env)).toEqual([false, false, true])
})
