import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { expect, test, SHOWN_CHAT } from '../fixtures'
import { shotPath } from '../shot'

// The simple message box (the default) always shows the chat's permission mode and model, and a Bot's controls card changes them.
type Env = { url: string; token: string; throwaway: string }
const api = async (env: Env, method: string, path: string, body?: unknown) => (await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>
const layout = async (env: Env, composerControls: 'simple' | 'full') => api(env, 'PUT', '/api/settings', { ...(await api(env, 'GET', '/api/settings')), composerControls })
const box = (page: Page) => page.locator(`${SHOWN_CHAT} .composer`)
const shoot = async (page: Page, name: string, project: string) => { const p = shotPath('simple-mode-model', `${name}-${project}.png`); mkdirSync(dirname(p), { recursive: true }); await page.screenshot({ path: p }) }

test.beforeEach(async ({ page, env }) => {
  await layout(env, 'simple')
  await api(env, 'PATCH', `/api/agents/${env.throwaway}`, { autonomy: 'careful', skipPermissions: false, autoMode: false, planMode: false })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await expect(box(page)).toHaveClass(/cshell-inline/)
})
test.afterEach(async ({ env }) => { await layout(env, 'full') })

test('mode and model show with nothing picked, change from the message box, and never squeeze the text', async ({ page }, info) => {
  const c = box(page), mode = c.getByRole('button', { name: /^Mode:/ }), model = c.getByRole('button', { name: /^Model:/ }), field = c.locator('textarea')
  await expect(mode).toHaveAccessibleName('Mode: Ask first')
  await expect(model).toBeVisible()
  await shoot(page, 'default', info.project.name)
  const [b, f, m, s] = await Promise.all([c, field, mode, c.getByRole('button', { name: 'Send', exact: true })].map(async (l) => (await l.boundingBox())!))
  expect(f.width, 'room to type').toBeGreaterThan(b.width > 560 ? 200 : b.width - 40)
  for (const x of [m, s]) { expect(x.x).toBeGreaterThanOrEqual(b.x); expect(x.x + x.width).toBeLessThanOrEqual(b.x + b.width + 1) }
  await mode.click()
  await page.getByRole('menuitemcheckbox', { name: /^Auto/ }).click()
  await expect(mode).toHaveAccessibleName('Mode: Auto')
  await mode.click()
  await page.getByRole('menuitemcheckbox', { name: /^Ask first/ }).click()
  await expect(mode).toHaveAccessibleName('Mode: Ask first') // back on the usual mode, it is still there
})

test('a narrow message box puts the text on its own line, with nothing cut off', async ({ page }) => {
  const c = box(page)
  await c.evaluate((el) => { (el as HTMLElement).style.width = '380px' })
  const [b, f, m, s] = await Promise.all([c, c.locator('textarea'), c.getByRole('button', { name: /^Mode:/ }), c.getByRole('button', { name: 'Send', exact: true })].map(async (l) => (await l.boundingBox())!))
  expect(f.width).toBeGreaterThan(330)
  expect(m.y).toBeGreaterThanOrEqual(f.y + f.height - 1)
  expect(s.x + s.width).toBeLessThanOrEqual(b.x + b.width + 1)
})

test('the controls card: its permission select asks before a looser mode, matches the message box, links to a setting, and closes', async ({ page, env }, info) => {
  const sessionId = (await api(env, 'GET', '/api/agents')).find((a: any) => a.id === env.throwaway).currentSessionId
  const data = { agentId: env.throwaway, title: 'Change this chat', show: ['model', 'effort', 'permissions'], setting: { id: 'chat.composer-controls', label: 'Message box', page: 'Settings > Chat', target: 'settings:chat#chat.composer-controls' } }
  const entry = { seq: 1, updatedSeq: 1, entryId: 'controls-1', agentId: env.throwaway, sessionId, createdAt: Date.now(), body: { kind: 'widget', pluginId: 'chatprefs', type: 'chatprefs.controls', state: 'active', fallback: 'Change this chat', data } }
  await page.route((u) => u.pathname === `/api/agents/${env.throwaway}/transcript`, (r) => r.fulfill({ json: { entries: [entry] } }))
  await page.reload()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  const card = page.locator(`${SHOWN_CHAT} .wg`).filter({ hasText: 'Change this chat' })
  const mode = card.getByRole('combobox', { name: 'Permission mode' }), list = page.getByRole('listbox', { name: 'Permission mode' })
  await expect(mode).toHaveText('Ask first')
  await shoot(page, 'card', info.project.name)
  await mode.click()
  await expect(list.getByRole('option')).toHaveCount(3)
  await expect(list.getByRole('option', { name: 'Skip permissions' })).toHaveCount(0) // never on offer from a Bot's card
  await list.getByRole('option', { name: /^Act on its own/ }).click()
  await page.getByRole('dialog', { name: 'Act on its own?' }).getByRole('button', { name: 'Cancel' }).click()
  await expect(mode).toHaveText('Ask first')
  await mode.click()
  await list.getByRole('option', { name: /^Auto/ }).click()
  await expect(box(page).getByRole('button', { name: /^Mode:/ })).toHaveAccessibleName('Mode: Auto')
  await card.getByRole('button', { name: 'Open Message box' }).click()
  await expect(page.locator('.settings-page [data-setting="chat.composer-controls"]')).toBeVisible()
})
