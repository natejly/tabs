import { writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'

const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/threads-composer'

test('every thread is a tab in one scrolling strip (no five-tab cap since the workbench), others are found with ⌘N; model and mode sit under the composer', async ({ page, env, size }) => {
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
  expect(await tabs.count()).toBeGreaterThanOrEqual(10) // each new thread opens as a tab (Workbench.tsx); the strip scrolls instead of capping
  expect(await tabs.count()).toBeGreaterThanOrEqual(2)
  // the first thread is the Bot's Main chat: a pane source, not a tab (#828), so the running one has no tab; the thread whose reply waits for the owner shows its state on its tab
  if (size.width > 1000) await expect(page.getByRole('tab').filter({ has: page.getByRole('img', { name: 'Needs you' }) })).toHaveCount(1, { timeout: 20_000 }) // eleven Chrome-style tabs squeeze to their icons in the 900px window (state dot hidden): asserted at the wide size only
  // the strip scrolls sideways when full (small window) and keeps the focused tab in view; the page itself never scrolls
  await tabs.last().click(); await tabs.first().click() // pick the far ends: the focused one is scrolled into view
  const [on, strip] = [await page.locator('.wb-tab.on').boundingBox(), await page.locator('.wb-tabs').boundingBox()]
  expect(on!.x + on!.width).toBeLessThanOrEqual(strip!.x + strip!.width + 1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  // the All threads popover is gone: the ⌘N box finds any thread, running ones first
  await page.keyboard.press('ControlOrMeta+n')
  await page.keyboard.type('garden')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: /Garden/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: 'All threads' })).toHaveCount(0)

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
  await meta.getByRole('button', { name: 'Plan' }).click()
  await expect(meta.getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-pressed', 'true')
  await page.setViewportSize({ width: 520, height: 900 })
  await expect(meta).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  const r = (await meta.boundingBox())!
  const c = (await page.locator('.composer').boundingBox())!
  expect(r.x + r.width).toBeLessThanOrEqual(c.x + c.width + 1)
  await shotRow('composer-row-narrow')
})
