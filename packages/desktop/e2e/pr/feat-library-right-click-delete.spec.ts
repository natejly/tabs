import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

/** Like ../library's openLibraryTab, minus its `.composer textarea` wait, which on base build matches two composers (strict-mode violation). */
async function openLibraryTab(page: Page, bot: string) {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(bot)
  const row = page.locator('.palette').getByRole('option').filter({ hasText: new RegExp(`^[\\sz]*${bot}(?![0-9])`) }).filter({ hasNotText: /Main chat|^Ask / }).first()
  if (await row.waitFor({ timeout: 15_000 }).then(() => true, () => false)) await row.click()
  else await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  const pane = page.getByRole('region', { name: 'Library files' })
  await expect(pane).toBeVisible()
  await expect(pane.getByLabel(`Choose files to add to ${bot}'s library`, { exact: true })).toBeAttached()
  return pane
}

const BOT = 'Bot 05'
type Env = { url: string; token: string }
async function api(env: Env, method: string, path: string, body?: unknown) {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.status === 204 ? null : (r.json() as Promise<any>)
}
const botId = async (env: Env) => ((await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === BOT)!.id
const exists = async (env: Env, id: string) => (await fetch(`${env.url}/api/files/${id}`, { headers: { authorization: `Bearer ${env.token}` } })).ok

test('Library: right-click a file, Move to Trash, it leaves the grid and the server; Undo brings it back', async ({ page, env }) => {
  const f = await api(env, 'POST', '/api/files', { agentId: await botId(env), path: 'rc-trash-me.md', text: 'bye' })
  const pane = await openLibraryTab(page, BOT)
  const tile = pane.locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: /^rc-trash-me\.md$/ }) })
  await expect(tile).toBeVisible()
  await tile.getByRole('button').first().click({ button: 'right' })
  const menu = page.getByRole('menu')
  for (const name of ['Open in new tab', 'Open side by side', 'Rename', 'Duplicate', 'Download', 'Version history', 'Move to Trash']) await expect(menu.getByRole('menuitem', { name })).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Move to Trash' }).click()
  await expect(tile).toHaveCount(0)
  await expect.poll(() => exists(env, f.id)).toBe(false)
  await page.locator('[data-sileo-button]', { hasText: 'Undo' }).last().click()
  await expect(tile).toBeVisible()
  await expect.poll(async () => ((await api(env, 'GET', `/api/library?agentId=${await botId(env)}&q=rc-trash-me`)) as { items: { title: string }[] }).items.map((i) => i.title)).toEqual(['rc-trash-me.md']) // back under the same name (the restored file may take a new id)
})

test('Library: the context-menu key opens the menu on the focused tile, Escape keeps the file', async ({ page, env }) => {
  const f = await api(env, 'POST', '/api/files', { agentId: await botId(env), path: 'rc-keyboard.md', text: 'kb' })
  const pane = await openLibraryTab(page, BOT)
  const btn = pane.locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: /^rc-keyboard\.md$/ }) }).getByRole('button').first()
  await btn.focus()
  await page.keyboard.press('Shift+F10')
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: 'Move to Trash' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(btn).toBeVisible()
  expect(await exists(env, f.id)).toBe(true)
})

test('Library: the Delete key on a focused tile moves it to Trash', async ({ page, env }) => {
  const f = await api(env, 'POST', '/api/files', { agentId: await botId(env), path: 'rc-delkey.md', text: 'dk' })
  const pane = await openLibraryTab(page, BOT)
  const tile = pane.locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: /^rc-delkey\.md$/ }) })
  await tile.getByRole('button').first().focus()
  await page.keyboard.press('Delete')
  await expect(tile).toHaveCount(0)
  await expect.poll(() => exists(env, f.id)).toBe(false)
})

test('Library: a failed delete puts the tile back and shows the error', async ({ page, env }) => {
  test.info().annotations.push({ type: 'allow-console-error', description: 'status of 500' }) // the stubbed refusal
  const f = await api(env, 'POST', '/api/files', { agentId: await botId(env), path: 'rc-fails.md', text: 'stay' })
  const pane = await openLibraryTab(page, BOT)
  const tile = pane.locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: /^rc-fails\.md$/ }) })
  await expect(tile).toBeVisible()
  await page.route(`**/api/files/${f.id}`, async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    await new Promise((r) => setTimeout(r, 400)) // long enough to see the optimistic removal first
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'disk on fire' }) })
  })
  await tile.getByRole('button').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to Trash' }).click()
  await expect(tile).toHaveCount(0) // gone at once
  await expect(tile).toBeVisible() // restored on failure
  await expect(page.getByText(/disk on fire/).first()).toBeVisible()
  expect(await exists(env, f.id)).toBe(true)
})
