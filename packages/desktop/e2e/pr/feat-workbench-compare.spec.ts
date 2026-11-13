import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

const OUT = '/Users/natejly/Desktop/personal-agent/qa-shots/workbench-compare'
const rail = (page: Page, name: string) => page.locator(`.rail-tile[aria-label="${name}"]`)

/** Both themes from the one project, as the other specs do. */
async function shot(page: Page, env: { url: string; token: string }, name: string) {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const put = async (theme: string) => fetch(env.url + '/api/settings', { method: 'PUT', headers: h, body: JSON.stringify({ ...(await (await fetch(env.url + '/api/settings', { headers: h })).json() as object), theme }) })
  const start = ((await (await fetch(env.url + '/api/settings', { headers: h })).json()) as { theme: string }).theme
  for (const t of ['dark', 'light']) {
    await put(t)
    await page.waitForFunction((v) => (document.documentElement.getAttribute('data-theme') ?? 'dark') === v, t)
    await page.waitForTimeout(600)
    await page.screenshot({ path: `${OUT}/${name}-${await page.evaluate(() => innerWidth)}-${t}.png` })
  }
  await put(start)
}

test('Send to two: two read-only panes with cost and time, Keep archives the other thread, Undo restores it', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}` }
  const bots = await (await fetch(env.url + '/api/agents', { headers: h })).json() as { id: string; name: string }[]
  const id = (n: string) => bots.find((b) => b.name === n)!.id
  const threads = async (bot: string) => await (await fetch(`${env.url}/api/agents/${id(bot)}/threads`, { headers: h })).json() as { id: string; archived: boolean }[]

  await rail(page, 'Bot 01').click()
  await page.getByRole('button', { name: 'Send to two' }).click()
  const dlg = page.getByRole('dialog', { name: 'Compare' })
  await expect(dlg.getByText('Ask two at once')).toBeVisible()
  await dlg.getByLabel('Prompt for both').fill('compare-e2e: say hello in one line')
  await dlg.getByLabel('B: Bot').selectOption({ label: 'Bot 02' })
  await expect(dlg.getByText(/Costs double/)).toBeVisible()
  await shot(page, env, '1-setup')
  await dlg.getByRole('button', { name: 'Send to two' }).click()

  const panes = dlg.locator('.cmp-pane')
  await expect(panes).toHaveCount(2)
  for (const p of await panes.all()) {
    await expect(p.locator('.cmp-phase')).toHaveText('Ready', { timeout: 30_000 })
    await expect(p.locator('.cmp-reply')).toContainText('Mock reply')
    await expect(p.locator('.cmp-pane-foot')).toContainText(/\d+ words/)
    await expect(p.locator('.cmp-pane-foot')).toContainText(/\d+(\.\d)? s|ms|m \d+s/)
  }
  await shot(page, env, '2-two-panes')

  const t1 = (await threads('Bot 01')).find((t) => !t.archived && true)!
  await panes.first().getByRole('button', { name: 'Keep this one' }).click()
  await expect(dlg.getByRole('status').filter({ hasText: /Kept Bot 01/ })).toBeVisible()
  await expect(panes.nth(1).locator('.cmp-phase')).toHaveText('Archived')
  await expect.poll(async () => (await threads('Bot 02')).some((t) => t.archived)).toBe(true)
  expect((await threads('Bot 01')).every((t) => !t.archived)).toBe(true)
  await shot(page, env, '3-kept')

  await dlg.getByRole('button', { name: 'Undo' }).click()
  await expect(dlg.getByRole('status').filter({ hasText: /Kept/ })).toHaveCount(0)
  await expect.poll(async () => (await threads('Bot 02')).some((t) => t.archived)).toBe(false)
  void t1
  await dlg.getByRole('button', { name: 'Close compare' }).click()
  await expect(dlg).toHaveCount(0)
})
