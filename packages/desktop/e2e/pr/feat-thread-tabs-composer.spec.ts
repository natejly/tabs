import { writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'

const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/threads-composer'

test('thread tabs show at most five with an All threads menu; model and mode sit under the composer', async ({ page, env }) => {
  const call = async (method: string, path: string, body?: unknown) => (await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>
  writeFileSync(env.fakeScript, JSON.stringify({ long: { match: 'hold long', reply: 'Done.', holdMs: 120_000 }, short: { match: 'hold short', reply: 'Done.', holdMs: 5_000 } }))
  const bot = ((await call('GET', '/api/agents')) as any[]).find((a) => a.name === 'Bot 01')
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  const box = page.locator('.composer textarea')
  // Thread 1 keeps running; thread 2 replies a few seconds after we leave it (a reply waiting for the owner).
  await box.fill('hold long'); await box.press('Enter')
  await call('POST', `/api/agents/${bot.id}/threads`)
  await box.fill('hold short'); await box.press('Enter')
  const titles = ['Plan the Lisbon trip', 'Weekly review', 'Invoices for October', 'Fix the printer', 'Reading list', 'Taxes', 'Gym schedule', 'Birthday ideas', 'Podcast notes', 'Garden', 'Move apartment']
  for (let i = 0; i < 10; i++) {
    const t = await call('POST', `/api/agents/${bot.id}/threads`)
    await call('PATCH', `/api/agents/${bot.id}/threads/${t.id}`, { title: titles[i + 1] })
    await new Promise((r) => setTimeout(r, 15))
  }
  const ts = ((await call('GET', `/api/agents/${bot.id}/threads`)) as any[]).sort((x, y) => x.createdAt - y.createdAt)
  await call('PATCH', `/api/agents/${bot.id}/threads/${ts[0].id}`, { title: titles[0] })
  await call('PATCH', `/api/agents/${bot.id}/threads/${ts[1].id}`, { title: titles[1] })
  await page.waitForTimeout(7000)
  await page.reload()
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  await expect(page.getByRole('tab').first()).toBeVisible()
  const tabs = page.getByRole('tab')
  expect(await tabs.count()).toBeLessThanOrEqual(5)
  expect(await tabs.count()).toBeGreaterThanOrEqual(2)
  await expect(page.getByRole('tab', { name: /Working/ })).toHaveCount(1) // the running thread stays visible though it is old
  // no horizontal scrolling in the strip
  expect(await page.locator('.thread-tabs').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
  const all = page.getByRole('button', { name: 'All threads' })
  await expect(all).toContainText('+')
  await page.screenshot({ path: `${SHOTS}/header.png`, clip: { x: 0, y: 0, width: 1600, height: 80 } })
  await all.click()
  const opts = page.getByRole('listbox', { name: 'All threads' }).getByRole('option')
  expect(await opts.count()).toBeGreaterThanOrEqual(12)
  await expect(page.getByRole('combobox', { name: 'Search threads' })).toBeFocused()
  await page.screenshot({ path: `${SHOTS}/more-menu.png`, clip: { x: 0, y: 0, width: 1600, height: 520 } })
  await page.keyboard.type('garden')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: /Garden/ })).toHaveAttribute('aria-selected', 'true')
  await expect(all).toBeVisible()

  // header has no model picker; the row under the composer has model + mode
  await expect(page.locator('.chat-float .mp')).toHaveCount(0)
  const meta = page.locator('.composer-meta')
  await expect(meta.locator('.mp-trigger')).toBeVisible()
  await expect(meta.locator('.mode-label')).toBeVisible()
  await expect(page.locator('.composer .mode-label')).toHaveCount(0)
  const shotRow = async (name: string) => { const b = (await page.locator('.composer').boundingBox())!; const m = (await meta.boundingBox())!; const vw = page.viewportSize()?.width ?? 1600; await page.screenshot({ path: `${SHOTS}/${name}.png`, clip: { x: Math.max(0, b.x - 20), y: Math.max(0, b.y - 20), width: Math.min(vw - Math.max(0, b.x - 20), b.width + 40), height: m.y + m.height - b.y + 40 } }) }
  await shotRow('composer-row')
  await meta.locator('.mp-trigger').click()
  await expect(page.getByRole('dialog', { name: 'Choose a model' })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/model-menu.png` })
  await page.keyboard.press('Escape')
  await page.locator('.composer textarea').click()
  await page.locator('.composer textarea').press('Shift+Tab')
  await expect(meta.locator('.mode-label')).toHaveText('Plan')
  await page.setViewportSize({ width: 520, height: 900 })
  await expect(meta).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  const r = (await meta.boundingBox())!
  const c = (await page.locator('.composer').boundingBox())!
  expect(r.x + r.width).toBeLessThanOrEqual(c.x + c.width + 1)
  await shotRow('composer-row-narrow')
})
