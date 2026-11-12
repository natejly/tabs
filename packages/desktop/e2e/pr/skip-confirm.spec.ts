import { expect, test } from '../fixtures'

type Env = { url: string; token: string }
const flags = async (env: Env) => {
  const r = await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })
  const a = ((await r.json()) as any[]).find((x) => x.name === 'Bot 01')
  return [!!a.planMode, !!a.skipPermissions, !!a.autoMode]
}

test('Shift+Tab into Skip permissions asks first; Cancel leaves Plan, Turn on enables Skip, leaving Skip needs no dialog', async ({ page, env }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  const box = page.locator('.composer textarea')
  const label = page.locator('.composer-meta .mode-label')
  const dlg = page.getByRole('dialog', { name: 'Skip permissions?' })
  await box.click()
  await expect(label).toHaveText('Auto') // new chats start in Auto
  await box.press('Shift+Tab'); await expect(label).toHaveText('Plan')
  await box.press('Shift+Tab')
  await expect(dlg).toBeVisible()
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await expect(label).toHaveText('Plan')
  expect(await flags(env)).toEqual([true, false, false])
  await box.click()
  await box.press('Shift+Tab')
  await dlg.getByRole('button', { name: 'Turn on' }).click()
  await expect(label).toHaveText('Skip permissions')
  expect(await flags(env)).toEqual([false, true, false])
  await expect(box).toBeFocused()
  await box.press('Shift+Tab') // leaving Skip: no dialog
  await expect(dlg).toHaveCount(0)
  await expect(label).toHaveText('Ask')
  expect(await flags(env)).toEqual([false, false, false])
})
