import { expect, test } from '../fixtures'

/** fix/rail-nav (F13, F14, F29, F30 + unslop 2): names, the working pill menu, stable crew section, tooltips that close, the 3px active bar. */
type Env = { url: string; token: string }
const call = async (e: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(e.url + path, { method, headers: { authorization: `Bearer ${e.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return r.json().catch(() => ({}))
}
test.afterEach(async ({ env }) => {
  const e = env as unknown as Env
  const { crews } = await call(e, 'GET', '/api/crews')
  for (const c of crews.filter((x: { name: string }) => x.name === 'Pier')) await call(e, 'DELETE', `/api/crews/${c.id}`)
})

test('rail names: Library and Search, never Files or More', async ({ page }) => {
  const labels = await page.locator('.rail-nav button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  expect(labels).toEqual(['Library', 'Search', 'Settings'])
  await expect(page.locator('.rail').getByRole('button', { name: 'Files', exact: true })).toHaveCount(0)
  await expect(page.locator('.rail').getByRole('button', { name: 'More', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await expect(page.getByRole('main', { name: 'Library' })).toBeVisible()
})

test('active rail tile: a soft Bot-tinted square, no ring, glow or bar', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  const t = await page.locator('.rail-tile.rail-bot.active').first().evaluate((e) => {
    const b = getComputedStyle(e, '::before'); const c = getComputedStyle(e)
    return { shadow: c.boxShadow, outline: c.outlineStyle, radius: c.borderTopLeftRadius, bar: b.content, bg: c.backgroundColor }
  })
  expect(t).toMatchObject({ shadow: 'none', outline: 'none', radius: '16px', bar: 'none' })
  expect(t.bg).not.toBe('rgba(0, 0, 0, 0)') // the tint
})

test('the chat name pill and the ⋯ button open real menus', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  const pill = page.getByTestId('chat-identity').first()
  await pill.click()
  const menu = page.locator('.ctx-menu')
  await expect(menu.getByRole('menuitem', { name: 'Start fresh' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Bot settings' })).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Bot settings' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTestId('chat-menu').click({ force: true })
  for (const n of ['Start fresh', 'Bot settings', 'Details']) await expect(page.locator('.ctx-menu').getByRole('menuitem', { name: n })).toBeVisible()
})

test('crew pill: Members and Crew settings; collapsing Crews keeps the open crew, with a count', async ({ page, env }) => {
  const e = env as unknown as Env
  const agents = (await call(e, 'GET', '/api/agents')) as { id: string; name: string }[]
  const crew = await call(e, 'POST', '/api/crews', { name: 'Pier', memberIds: ['Bot 01', 'Bot 02'].map((n) => agents.find((a) => a.name === n)!.id) })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator('.rail').locator(`[data-id="${crew.id}"]`).first().click()
  await page.getByTestId('chat-identity').first().click()
  await expect(page.locator('.ctx-menu').getByRole('menuitem', { name: 'Members' })).toBeVisible()
  await page.locator('.ctx-menu').getByRole('menuitem', { name: 'Crew settings' }).click()
  await expect(page.getByRole('dialog', { name: 'Crew settings' })).toBeVisible()
  await page.keyboard.press('Escape')
  // collapse: the header shows the count, the open crew's tile stays
  const head = page.locator('.rail-head', { hasText: /crews/i })
  await head.click()
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  await expect(head.locator('.rail-head-n')).toHaveText('2')
  await expect(page.locator('.rail').locator(`[data-id="${crew.id}"]`).first()).toBeVisible()
  await page.locator('.rail-bot').first().click() // leave the crew before afterEach deletes it (a selected, deleted crew 404s)
  await expect(page.locator('.rail-tile.active').first()).toBeVisible()
  await page.waitForTimeout(500)
})

test('tooltips: one at a time, gone when a menu opens', async ({ page }) => {
  await page.reload() // a clean app: the crew test above deleted its crew while it was selected
  await page.locator('.rail').waitFor()
  const tiles = page.locator('.rail-nav button')
  await tiles.nth(0).hover(); await expect(page.locator('.tip')).toHaveCount(1)
  await tiles.nth(1).hover(); await page.waitForTimeout(200)
  expect(await page.locator('.tip').count()).toBeLessThanOrEqual(1)
  await page.locator('.rail-bot').first().click({ button: 'right' })
  await expect(page.locator('.ctx-menu')).toBeVisible()
  await expect(page.locator('.tip')).toHaveCount(0)
})
