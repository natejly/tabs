import { readFileSync, writeFileSync } from 'node:fs'
import { boxOf, expect, test, type Box } from '../fixtures'

const call = (env: { url: string; token: string }, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  })

/** The dot sits on the icon, not at the far end of the row. */
const onIcon = (dot: Box, icon: Box) =>
  dot.x < icon.x + icon.width + 10 && dot.x + dot.width > icon.x - 10 && dot.y < icon.y + icon.height + 10 && dot.y + dot.height > icon.y - 10

test('agent rows show the icon, with the unread and waiting dots on it', async ({ page, env }) => {
  test.setTimeout(90_000)
  const agents = await call(env, 'GET', '/api/agents') as { id: string; name: string }[]
  const id = (name: string) => agents.find((a) => a.name === name)!.id
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
  await page.reload()
  await page.locator('.rail.wide').waitFor()

  const row = (name: string) => page.locator(`.rail-rows .rail-row[data-id="${id(name)}"]`)
  const rows = page.locator('.rail-rows .rail-row[data-id]:not(.rail-row-crew)') // crew rows wear a folder of member avatars, so they hold several .pb
  expect(await rows.count()).toBeGreaterThan(3)
  const n = await rows.count()
  for (let i = 0; i < n; i++) await expect(rows.nth(i).locator('.pb, .bhm, .ava-rail')).toHaveCount(1)
  await expect(page.locator('.rail-initial')).toHaveCount(0)

  const b01 = row('Bot 01')
  await b01.scrollIntoViewIfNeeded()
  const icon = await boxOf(b01.locator('.ava-rail'))
  const name = await boxOf(b01.locator('b'))
  expect(icon.x + icon.width).toBeLessThanOrEqual(name.x + 1)
  const home = row('Boathouse')
  await home.scrollIntoViewIfNeeded()
  await expect(home.locator('.bhm, .ava-rail')).toBeVisible()

  await b01.click()
  await call(env, 'PATCH', `/api/agents/${id('Bot 05')}`, { markedUnread: true })
  const b05 = row('Bot 05')
  await expect(b05.getByRole('img', { name: 'Unread messages' })).toBeVisible()
  expect(onIcon(await boxOf(b05.getByRole('img', { name: 'Unread messages' })), await boxOf(b05.locator('.ava-rail')))).toBe(true)

  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), danger: { match: 'run the dangerous push', tool: 'box_shell', input: { command: 'git push --force origin main' } } }, null, 2))
  try {
    await row('Bot 02').click()
    const box = page.locator('.composer textarea')
    await box.fill('please run the dangerous push')
    await box.press('Enter')
    const card = page.getByRole('group', { name: /^Approval:/ })
    await expect(card).toBeVisible({ timeout: 20_000 })
    await b01.click()
    const b02 = row('Bot 02')
    const dot = b02.getByRole('img', { name: 'Needs your OK' })
    await expect(dot).toBeVisible()
    await expect(b02.locator('.ava-rail')).toBeVisible()
    expect(onIcon(await boxOf(dot), await boxOf(b02.locator('.ava-rail')))).toBe(true)
    await b02.click()
    await card.getByRole('button', { name: /^Not now/ }).click()
  } finally {
    writeFileSync(env.fakeScript, before)
  }
})
