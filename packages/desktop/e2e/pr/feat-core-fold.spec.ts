import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const FOLDED = ['Memory', 'Web', 'Routines', 'Subagents', 'Docs', 'Canvas', 'Files']

const openApps = async (page: import('@playwright/test').Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Apps')
  await page.locator('.app-card').first().waitFor({ timeout: 30_000 }) // cold start: the plugin list loads after the tab opens
}
const card = (page: import('@playwright/test').Page, title: string) => page.locator('.app-card').filter({ has: page.locator('strong', { hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) })

test('Apps: folded plugins live under Core; default badges on the rest', async ({ page, env }) => {
  const get = async (path: string) => (await fetch(env.url + path, { headers: { authorization: `Bearer ${env.token}` } })).json() as Promise<any>
  await openApps(page)
  await expect(card(page, 'Core')).toBeVisible()
  for (const n of FOLDED) await expect(card(page, n)).toHaveCount(0)
  const core = card(page, 'Core')
  for (const n of FOLDED) await expect(core).toContainText(n)
  await expect(core).not.toContainText('On for new Bots')
  await expect(core).not.toContainText('Generative UI') // #597 took genui out of Core: it is an ordinary app, off by default
  await expect(card(page, 'Generative UI')).toBeVisible()
  await expect(card(page, 'Generative UI').locator('.badge', { hasText: 'Off for new Bots' })).toBeVisible()
  for (const n of ['Your computer', 'Code mode']) await expect(card(page, n).locator('.badge', { hasText: 'On for new Bots' })).toBeVisible()
  await expect(card(page, 'Bot computers (containers)').locator('.badge', { hasText: 'Off for new Bots' })).toBeVisible() // #637: renamed, and off until the owner turns it on
  const off = ((await get('/api/plugins/manage')) as { id: string; name: string; kind: string; app?: boolean; defaultOn?: boolean }[]).find((r) => r.defaultOn === false && r.kind === 'builtin' && !r.app && !r.id.startsWith('pkg:'))!
  await expect(card(page, off.name).locator('.badge', { hasText: 'Off for new Bots' })).toBeVisible()
})

test('Core detail: Web opens with tool policies and no per-Bot switches; Your computer keeps its switches', async ({ page }) => {
  await openApps(page)
  await card(page, 'Core').click()
  await expect(page.getByText('On for every Bot.')).toBeVisible()
  await expect(page.getByRole('switch')).toHaveCount(0)
  await page.locator('.app-detail').getByRole('button', { name: /^Web/ }).click()
  await expect(page.getByRole('heading', { name: 'Web', exact: true })).toBeVisible()
  await expect(page.getByText('Part of Core. On for every Bot.')).toBeVisible()
  await expect(page.getByRole('radiogroup', { name: /policy$/ }).first()).toBeVisible()
  await expect(page.getByRole('switch')).toHaveCount(0)

  await page.getByRole('button', { name: 'Apps', exact: true }).click()
  await card(page, 'Your computer').click()
  const sw = page.getByRole('switch', { name: /can use Your computer$/ }).first()
  await expect(sw).toBeVisible()
  const before = await sw.getAttribute('aria-checked')
  await sw.click()
  await expect(sw).not.toHaveAttribute('aria-checked', before!)
  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', before!)
})

test('a stale disabledPlugins PUT does not hide a folded plugin', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const cur = await (await fetch(env.url + '/api/settings', { headers: h })).json()
  const r = await fetch(env.url + '/api/settings', { method: 'PUT', headers: h, body: JSON.stringify({ ...cur, disabledPlugins: ['memory', 'web', 'files'] }) })
  expect(r.ok).toBe(true)
  expect(((await (await fetch(env.url + '/api/settings', { headers: h })).json()) as { disabledPlugins: string[] }).disabledPlugins).toEqual([])
  await page.reload()
  await page.locator('.rail').waitFor()
  await openApps(page)
  await card(page, 'Core').click()
  for (const n of ['Memory', 'Web', 'Files']) await expect(page.locator('.app-detail').getByRole('button', { name: new RegExp(`^${n}`) })).toBeVisible()
  await expect(page.getByText('Needs setup')).toHaveCount(0)
})

test('a blank new Bot starts with computer, mac and code; unchecking still wins', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}` }
  const api = async (path: string) => (await fetch(env.url + path, { headers: h })).json() as Promise<any>
  const create = async (name: string, uncheck?: string) => {
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('option', { name: 'New bot', exact: true }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByRole('button', { name: /^Skip/ }).click()
    const tools = dlg.getByRole('group', { name: 'Tools' })
    for (const n of ['Own computer and browser', 'This Mac', 'Code']) await expect(tools.getByRole('checkbox', { name: n, exact: true })).toBeChecked()
    await expect(tools.getByRole('checkbox', { name: 'Gmail and Calendar', exact: true })).not.toBeChecked()
    for (const n of FOLDED) await expect(tools.getByRole('checkbox', { name: n })).toHaveCount(0)
    if (uncheck) await tools.getByRole('checkbox', { name: uncheck, exact: true }).uncheck()
    await dlg.getByLabel('Name').fill(name)
    await dlg.getByRole('button', { name: 'Create' }).click()
    await expect(dlg).toHaveCount(0)
    return ((await api('/api/agents')) as { id: string; name: string; plugins?: string[] }[]).find((a) => a.name === name)!
  }
  const a = await create('Defaults Bot')
  for (const id of ['computer', 'mac', 'code']) expect(a.plugins).toContain(id)
  const b = await create('No Mac Bot', 'This Mac')
  expect(b.plugins).not.toContain('mac')
  for (const id of ['computer', 'code']) expect(b.plugins).toContain(id)
  const web = ((await api('/api/apps')) as { id: string; usedBy: string[] }[]).find((r) => r.id === 'web')!
  expect(web.usedBy).toContain(b.id)
})

test('More menu lists Memory and opens the Memory page', async ({ page }) => {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'Memory', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Memory', exact: true }).first()).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
