import { shotPath } from '../shot'
import { join } from 'node:path'
import { expect, test } from '../fixtures'

const out = shotPath('settings3-qa', 'after')

/** t324: a new Bot's recommended tools are pre-checked for review, and the reviewed set is what it gets. */
test('new bot: recommended tools are pre-checked and can be changed before Create', async ({ page, env }) => {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'New bot', exact: true }).click()
  const dlg = page.getByRole('dialog')
  await dlg.locator('textarea').fill('Keep my inbox tidy and manage my calendar')
  await dlg.getByRole('button', { name: 'Continue' }).click()
  const tools = dlg.getByRole('group', { name: 'Tools' })
  await expect(tools).toBeVisible()
  await expect(tools.getByRole('checkbox', { name: 'Gmail and Calendar' })).toBeChecked()
  await expect(tools.getByRole('checkbox', { name: 'Web search' })).toBeChecked()
  await expect(tools.getByRole('checkbox', { name: 'Code' })).not.toBeChecked()
  await dlg.screenshot({ path: join(out, `${test.info().project.name}-newbot-tools.png`) })
  await page.locator('.rail').screenshot({ path: join(out, `${test.info().project.name}-sidebar.png`) })
  await tools.getByRole('checkbox', { name: 'Code' }).check()
  await tools.getByRole('checkbox', { name: 'Web search' }).uncheck()
  await dlg.getByLabel('Name').fill('Tool Review Bot')
  await dlg.getByRole('button', { name: 'Create' }).click()
  await expect(dlg).toHaveCount(0)
  const list = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { name: string; plugins?: string[] }[]
  const bot = list.find((a) => a.name === 'Tool Review Bot')!
  expect(bot.plugins).toContain('code')
  expect(bot.plugins).toContain('google')
  expect(bot.plugins).not.toContain('web')
  await expect(page.getByPlaceholder('Message Tool Review Bot…')).toBeVisible()
})
