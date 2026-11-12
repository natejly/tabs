import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

type Env = { url: string; token: string }
const api = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const bot01 = async (env: Env) => (await api(env, 'GET', '/api/agents')).agents?.find?.((a: any) => a.name === 'Bot 01')?.id ?? ((await api(env, 'GET', '/api/agents')) as any[]).find((a) => a.name === 'Bot 01').id

async function openFile(page: Page, name: string) {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  const fileBtn = tree.getByRole('button', { name, exact: true })
  if (!(await fileBtn.isVisible())) await tree.getByRole('button', { name: 'Bot 01' }).click()
  await fileBtn.click()
  const full = page.locator('.fullview')
  await full.waitFor()
  return full
}

test('Cmd+I Routines section lists a routine; Cmd+K default menu has Routines / New routine', async ({ page, env }) => {
  const id = await bot01(env)
  await api(env, 'POST', '/api/routines', { agentId: id, name: 'Daily rowing log', prompt: 'log', trigger: { kind: 'cron', cron: '0 9 * * *' } })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator('.rail-tile[aria-label="Bot 01"]').click()
  await page.keyboard.press('ControlOrMeta+i')
  const pane = page.locator('.right-pane')
  await expect(pane.getByRole('heading', { name: 'Routines' })).toBeVisible()
  await expect(pane).toContainText('Daily rowing log')
  await page.keyboard.press('ControlOrMeta+i')
  await page.keyboard.press('ControlOrMeta+Shift+t') // crews are Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  const list = page.locator('.palette-list')
  for (const t of ['Routines', 'New routine', 'New bot', 'New crew']) await expect(list.getByText(t, { exact: true }).first()).toBeVisible()
  await page.keyboard.press('Escape')
})

test('crew Details (right-click, Dev mode) shows Members, Purpose and Files; Routines only when it has some', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'General')
  const sw = page.getByRole('switch', { name: 'Dev mode' })
  if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click()
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator('.rail-tile[aria-label="Bot 01"]').click()
  // Details from the menu while another chat is showing must still open the pane (the request used to go to the outgoing chat).
  await page.locator('.rail-folder').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Details', exact: true }).click()
  const pane = page.locator('.right-pane')
  for (const h of ['Members', 'Purpose', 'Files']) await expect(pane.getByRole('heading', { name: h })).toBeVisible()
  await expect(pane.getByRole('heading', { name: 'Routines' })).toHaveCount(0) // empty: no heading, no empty text
  await expect(pane.getByText('No routines')).toHaveCount(0)
})

test('fullscreen: Source switch edits, back arrow and Esc return to the list, X goes to the library', async ({ page }) => {
  let full = await openFile(page, 'notes.txt')
  await expect(full.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
  await full.getByRole('button', { name: 'Source', exact: true }).click() // plain text has a View/Source switch, no Edit button
  await expect(full.locator('.cm-editor, textarea').first()).toBeVisible()
  await full.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.locator('.fullview')).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'All files' })).toBeVisible()
  full = await openFile(page, 'notes.md')
  await full.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.locator('.fullview')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Library' }).or(page.getByRole('navigation', { name: 'All files' })).first()).toBeVisible() // back on the library page, nothing auto-opened
})

test('HTML file renders in a sandboxed canvas://f frame; Edit source toggles', async ({ page, env }) => {
  await api(env, 'POST', '/api/files', { agentId: await bot01(env), name: 'layout-page.html', text: '<h1 id="x">Hello html</h1><script>document.title="ran"</script>' })
  const full = await openFile(page, 'layout-page.html')
  const frame = full.locator('iframe.viewer-frame')
  await expect(frame).toHaveAttribute('src', /^canvas:\/\/f\//)
  await expect(frame).toHaveAttribute('sandbox', /allow-scripts/)
  await expect(frame).not.toHaveAttribute('sandbox', /allow-same-origin/)
  await expect(page.frameLocator('.fullview iframe.viewer-frame').locator('#x')).toHaveText('Hello html')
  await full.getByRole('button', { name: 'Edit source' }).click()
  await expect(full.locator('iframe.viewer-frame')).toHaveCount(0)
  await full.getByRole('button', { name: 'Rendered' }).click()
  await expect(full.locator('iframe.viewer-frame')).toBeVisible()
})

test('agent file writes do not auto-open a side panel or viewer', async ({ page, env }) => {
  await page.locator('.rail-tile[aria-label="Bot 01"]').click()
  await expect(page.locator('.composer textarea')).toBeVisible()
  await api(env, 'POST', '/api/files', { agentId: await bot01(env), name: 'autoopen.md', text: '# new' })
  await page.waitForTimeout(1500)
  await expect(page.locator('.fullview, .right-pane, .side-panel')).toHaveCount(0)
})
