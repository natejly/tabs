import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const FOLDED = ['Memory', 'Web', 'Routines', 'Subagents', 'Docs', 'Canvas', 'Files']

const openApps = async (page: import('@playwright/test').Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Apps')
  await page.locator('.app-card').first().waitFor({ timeout: 30_000 }) // cold start: the plugin list loads after the tab opens
}
const card = (page: import('@playwright/test').Page, title: string) => page.locator('.app-card').filter({ has: page.locator('strong', { hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) })

const SECTIONS = ['Basics', 'Generative UI', 'Code', 'Computers', 'Self-improvement']
const coreRow = (page: import('@playwright/test').Page, name: string) => page.locator('.app-detail li').filter({ has: page.locator('strong', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) })

test('Apps: folded plugins live under Core; default badges on the rest', async ({ page, env }) => {
  const get = async (path: string) => (await fetch(env.url + path, { headers: { authorization: `Bearer ${env.token}` } })).json() as Promise<any>
  await openApps(page)
  await expect(card(page, 'Core')).toBeVisible()
  for (const n of [...FOLDED, 'Generative UI', 'Your computer', 'Code mode', 'Bot computers (containers)']) await expect(card(page, n)).toHaveCount(0) // none has a card of its own: Core lists them
  const core = card(page, 'Core')
  for (const n of SECTIONS) await expect(core).toContainText(n)
  await expect(core).not.toContainText('On for new Bots')
  // Core's detail shows each item's default: the sectioned ones keep a per-Bot default, the basics are always on.
  await core.click()
  for (const n of ['Your computer', 'Code mode']) await expect(coreRow(page, n).locator('summary')).toContainText('on for new Bots')
  await expect(coreRow(page, 'Bot computers (containers)').locator('summary')).toContainText('off for new Bots') // #637: renamed, and off until the owner turns it on
  for (const n of ['Memory', 'Web']) await expect(coreRow(page, n).locator('.badge', { hasText: 'Always on' })).toBeVisible()
  await page.getByRole('button', { name: 'Apps', exact: true }).click()
  const coreIds = new Set(((await get('/api/apps')) as { id: string; includes?: { id: string }[] }[]).flatMap((r) => r.includes ?? []).map((i) => i.id))
  const off = ((await get('/api/plugins/manage')) as { id: string; name: string; kind: string; app?: boolean; defaultOn?: boolean }[]).find((r) => r.defaultOn === false && r.kind === 'builtin' && !r.app && !r.id.startsWith('pkg:') && !coreIds.has(r.id))
  if (off) await expect(card(page, off.name).locator('.badge', { hasText: 'Off for new Bots' })).toBeVisible()
})

test('Core detail: Web opens with tool policies and no per-Bot switches; Your computer keeps its switches', async ({ page }) => {
  await openApps(page)
  await card(page, 'Core').click()
  await expect(page.getByText('On for every Bot.')).toBeVisible()
  await expect(page.getByRole('switch')).toHaveCount(0) // the per-Bot switches sit in closed details
  await page.locator('.app-detail').getByRole('button', { name: /^Web/ }).click()
  await expect(page.getByRole('heading', { name: 'Web', exact: true })).toBeVisible()
  await expect(page.getByText('Part of Core. On for every Bot.')).toBeVisible()
  await expect(page.getByRole('radiogroup', { name: /policy$/ }).first()).toBeVisible()
  await expect(page.getByRole('switch')).toHaveCount(0)

  await page.getByRole('button', { name: 'Apps', exact: true }).click()
  await card(page, 'Core').click()
  await coreRow(page, 'Your computer').locator('summary').click()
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
  for (const n of ['Memory', 'Web', 'Files']) {
    const row = page.locator('.app-detail').getByRole('button', { name: new RegExp(`^${n}`) })
    await expect(row).toBeVisible()
    await expect(row.getByText('Needs setup')).toHaveCount(0) // a hidden folded plugin would read as needing setup (other Core items may, for their own reasons)
  }
})

test('a blank new Bot starts with computer, mac, code, python and self-improvement; unchecking still wins', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}` }
  const api = async (path: string) => (await fetch(env.url + path, { headers: h })).json() as Promise<any>
  const create = async (name: string, uncheck?: string) => {
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await page.getByRole('option', { name: 'New bot', exact: true }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByRole('button', { name: /^Skip/ }).click()
    const tools = dlg.getByRole('group', { name: 'Tools' })
    for (const n of ['Own computer and browser', 'This Mac', 'Code mode', 'Python', 'Self-improvement']) await expect(tools.getByRole('checkbox', { name: n, exact: true })).toBeChecked()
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
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.locator('.palette input').fill('Memory') // More opens the ⌘N box (#812), which lists plugin pages once you type
  await page.getByRole('option', { name: /^Memory\b/ }).first().click() // the row's name carries its shortcut or verb hint
  await expect(page.getByRole('heading', { name: 'Memory', exact: true }).first()).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
