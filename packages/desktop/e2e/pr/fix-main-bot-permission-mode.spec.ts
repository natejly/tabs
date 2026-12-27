import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, SHOWN_CHAT } from '../fixtures'
import { shotPath } from '../shot'
import { openBotEditor } from '../settingsNav'

// The MAIN Bot (isMain, "Tabby"): the owner could not find or change its permission mode. Drives the default (simple) message box and the full one.
const shoot = async (page: Page, name: string, project: string) => { const p = shotPath('main-bot-permission-mode', `${name}-${project}.png`); mkdirSync(dirname(p), { recursive: true }); await page.screenshot({ path: p }) }
const box = (page: Page) => page.locator(`${SHOWN_CHAT} .composer`)
const chip = (page: Page) => box(page).getByRole('button', { name: /^Mode:/ })
type Env = { url: string; token: string }
const h = (env: Env) => ({ authorization: `Bearer ${env.token}`, 'content-type': 'application/json' })
const api = async (env: Env, method: string, path: string, body?: unknown) => (await fetch(env.url + path, { method, headers: h(env), body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>
const main = async (env: Env) => (await api(env, 'GET', '/api/agents')).find((a: any) => a.isMain) as { id: string; name: string; autoMode?: boolean; autonomy?: string; skipPermissions?: boolean }
const layout = (env: Env, composerControls: 'simple' | 'full') => api(env, 'GET', '/api/settings').then((s) => api(env, 'PUT', '/api/settings', { ...s, composerControls }))
const open = async (page: Page, env: Env) => {
  const m = await main(env)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${m.id}"]`).click()
  await expect(box(page)).toBeVisible()
  return m
}

test.beforeEach(async ({ page: _page, env }) => { // page first: its fixture puts the Bots back to their defaults when a new file starts
  const m = await main(env)
  await api(env, 'PATCH', `/api/agents/${m.id}`, { autonomy: 'careful', skipPermissions: false, autoMode: false, planMode: false })
})
test.afterEach(async ({ env }) => { await layout(env, 'full') })

test('simple message box (the default): the main Bot has a way to set the mode, and Auto sticks', async ({ page, env }, info) => {
  await layout(env, 'simple')
  const m = await open(page, env)
  await box(page).getByRole('button', { name: 'Attach files, mode and model' }).click()
  await page.getByRole('menuitem', { name: /^Mode: Ask first/ }).click()
  await shoot(page, 'simple-menu', info.project.name)
  await page.getByRole('menuitemcheckbox', { name: /^Auto/ }).click()
  await expect(chip(page)).toHaveAccessibleName('Mode: Auto')
  await expect.poll(async () => (await main(env)).autoMode).toBe(true)
  expect((await main(env)).autonomy).toBe('balanced')
  await page.reload()
  await page.locator(`.rail-bot[data-id="${m.id}"]`).click()
  await expect(chip(page)).toHaveAccessibleName('Mode: Auto')
  await shoot(page, 'simple-auto', info.project.name)
})

test('full message box: chip picks Auto and Act, survives reload, Mod+Shift+M cycles', async ({ page, env }, info) => {
  await layout(env, 'full')
  const m = await open(page, env)
  await expect(chip(page)).toHaveAccessibleName('Mode: Ask first')
  await chip(page).click()
  await page.getByRole('menuitemcheckbox', { name: /^Auto/ }).click()
  await expect(chip(page)).toHaveAccessibleName('Mode: Auto')
  await expect.poll(async () => (await main(env)).autoMode).toBe(true)
  await page.reload()
  await page.locator(`.rail-bot[data-id="${m.id}"]`).click()
  await expect(chip(page)).toHaveAccessibleName('Mode: Auto')
  const ta = box(page).locator('textarea')
  await ta.click()
  await ta.press('ControlOrMeta+Shift+M')
  await page.getByRole('dialog', { name: 'Act on its own?' }).getByRole('button', { name: 'Turn on', exact: true }).click()
  await expect(chip(page)).toHaveAccessibleName('Mode: Act on its own')
  await shoot(page, 'full-act', info.project.name)
})

const settingsBox = (page: Page) => page.getByTestId('bot-settings')
const modeSelect = (page: Page) => settingsBox(page).getByLabel('Permission mode')
// At 900x600 Bot settings is a tab that covers the chat: close it to get back to the composer.
const backToChat = async (page: Page) => {
  await page.keyboard.press('Escape')
  const close = page.getByRole('button', { name: 'Close tab Details' })
  if (await close.isVisible()) await close.click()
  await expect(box(page)).toBeVisible()
}

test('Bot settings: Permission mode is on the General tab (not under More), sticks across New chat and reload, and matches the chat chip', async ({ page, env }, info) => {
  await layout(env, 'full')
  const m = await open(page, env)
  await openBotEditor(page, m.id, 'General')
  await expect(modeSelect(page)).toBeVisible()
  await expect(settingsBox(page).locator('details.ed-more')).not.toHaveAttribute('open', '')
  await expect(modeSelect(page).locator('option')).toHaveText(['Ask first', 'Auto (review, then act)', 'Act on its own', 'Skip permissions'])
  await expect(modeSelect(page)).toHaveValue('ask')
  await shoot(page, 'bot-settings-general', info.project.name)

  await modeSelect(page).selectOption('review')
  await expect.poll(async () => (await main(env)).autoMode).toBe(true)
  expect((await main(env)).autonomy).toBe('balanced')
  await expect(settingsBox(page).getByText(/A reviewer checks writes and sends/)).toBeVisible()
  await shoot(page, 'bot-settings-auto', info.project.name)
  await backToChat(page)
  await expect(chip(page)).toHaveAccessibleName('Mode: Auto') // the chat shows it at once

  // A chip pick is for this chat only; the Bot settings value comes back on New chat.
  await chip(page).click()
  await page.getByRole('menuitemcheckbox', { name: /^Ask first/ }).click()
  await expect.poll(async () => (await main(env)).autonomy).toBe('careful')
  await openBotEditor(page, m.id, 'General')
  await expect(modeSelect(page)).toHaveValue('ask') // shows the chat's mode, and says new chats differ
  await expect(settingsBox(page).getByText('New chats start with Auto.')).toBeVisible()
  await expect(settingsBox(page).getByRole('button', { name: 'Keep for new chats' })).toBeVisible()
  await shoot(page, 'bot-settings-chat-pick', info.project.name)
  await backToChat(page)
  await api(env, 'POST', `/api/agents/${m.id}/fresh`)
  await expect.poll(async () => (await main(env)).autonomy).toBe('balanced')
  await page.reload()
  await page.locator(`.rail-bot[data-id="${m.id}"]`).click()
  await backToChat(page)
  await expect(chip(page)).toHaveAccessibleName('Mode: Auto')
  await openBotEditor(page, m.id, 'General')
  await expect(modeSelect(page)).toHaveValue('review')
})

test('Bot settings: Act on its own asks first; Skip permissions asks with the danger confirm', async ({ page, env }) => {
  await layout(env, 'full')
  const m = await open(page, env)
  await openBotEditor(page, m.id, 'General')
  await modeSelect(page).selectOption('act')
  const dialog = page.getByRole('dialog', { name: 'Act on its own?' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Turn on', exact: true }).click()
  await expect.poll(async () => (await main(env)).autonomy).toBe('high')
  await modeSelect(page).selectOption('skip')
  const danger = page.getByRole('alertdialog', { name: 'Skip permissions?' })
  await expect(danger).toBeVisible()
  await danger.getByRole('button', { name: 'Cancel' }).click()
  await expect(modeSelect(page)).toHaveValue('act')
  await settingsBox(page).getByRole('switch', { name: 'Plan first' }).click()
  await expect.poll(async () => !!(await api(env, 'GET', '/api/agents')).find((a: any) => a.id === m.id).planMode).toBe(true)
})
