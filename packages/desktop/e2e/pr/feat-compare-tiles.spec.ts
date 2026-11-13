import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

const OUT = '/Users/natejly/Desktop/personal-agent/qa-shots/compare-tiles'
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

test('/debate: two thread tabs tiled side by side, bar with cost and time, Keep closes and archives the other, Undo reopens it', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}` }
  const bots = await (await fetch(env.url + '/api/agents', { headers: h })).json() as { id: string; name: string }[]
  const id = (n: string) => bots.find((b) => b.name === n)!.id
  const threads = async (bot: string) => await (await fetch(`${env.url}/api/agents/${id(bot)}/threads`, { headers: h })).json() as { id: string; archived: boolean; compare?: { id: string } }[]

  await rail(page, 'Bot 01').click()
  const composer = page.getByRole('textbox', { name: 'Message' })
  await composer.fill('/debate compare-e2e: say hello in one line')
  await composer.press('Enter')
  const dlg = page.getByRole('dialog').filter({ hasText: 'Debate' })
  await expect(dlg.getByLabel('Prompt for both')).toHaveValue('compare-e2e: say hello in one line')
  await dlg.getByLabel('B: Bot').selectOption({ label: 'Bot 02' })
  await expect(dlg.getByText(/Costs double/)).toBeVisible()
  await shot(page, env, '1-setup')
  await dlg.getByRole('button', { name: 'Send to two' }).click()
  await expect(dlg).toHaveCount(0)

  // two thread tabs, both marked, tiled in two panes (the 900px window is under the split threshold: one pane, the other tab behind it)
  const small = test.info().project.name.startsWith('small'), n = small ? 1 : 2
  const [winner, loser] = small ? ['Bot 02', 'Bot 01'] : ['Bot 01', 'Bot 02'] // the one pane shown in a small window is the last opened (Bot 02)
  const vs = page.locator('.wb-tab', { has: page.locator('.wb-badge') })
  await expect(vs).toHaveCount(2)
  await expect(page.locator('.wb-stage')).toHaveAttribute('data-panes', String(n))
  const panes = page.locator('.wb-pane')
  await expect(panes).toHaveCount(n)
  for (const p of await panes.all()) {
    const bar = p.locator('.cmp-bar')
    await expect(bar.getByRole('button', { name: 'Keep this one' })).toBeEnabled({ timeout: 30_000 }) // enabled once the thread is ready
    await expect(bar).not.toContainText('spent') // status and cost are the work-item band's
    await expect(bar).toContainText(/\d+ words/)
    await expect(bar).toContainText(/\d+(\.\d)? s|ms|m \d+s/)
    await expect(p.getByText('Mock reply').first()).toBeVisible() // a normal chat bubble
  }
  await shot(page, env, '2-tiles')

  await panes.first().getByRole('button', { name: 'Keep this one' }).click()
  await expect(vs).toHaveCount(1)
  await expect(page.locator('.wb-pane')).toHaveCount(1)
  await expect.poll(async () => (await threads(loser)).filter((t) => t.compare).every((t) => t.archived)).toBe(true)
  expect((await threads(winner)).filter((t) => t.compare).every((t) => !t.archived)).toBe(true)
  await expect(page.locator('.cmp-bar .cmp-phase')).toHaveText('Kept')
  await shot(page, env, '3-kept')

  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(vs).toHaveCount(2)
  await expect(page.locator('.wb-pane')).toHaveCount(n)
  await expect.poll(async () => (await threads(loser)).some((t) => t.compare && t.archived)).toBe(false)
  await expect(page.locator('.cmp-bar').getByRole('button', { name: 'Keep this one' }).first()).toBeVisible()
})
