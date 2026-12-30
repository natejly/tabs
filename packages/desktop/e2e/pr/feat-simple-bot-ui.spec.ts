import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, SHOWN_CHAT } from '../fixtures'
import { shotPath } from '../shot'

// The simple Bot chat: a one-line message box that shows mode and model, with context in the + menu, and a Details panel that opens on the Bot and folds its settings away.
const shoot = async (page: Page, name: string, project: string) => { const p = shotPath('simple-bot-ui', `${name}-${project}.png`); mkdirSync(dirname(p), { recursive: true }); await page.screenshot({ path: p }) }
const save = (page: Page, env: { url: string; token: string }, patch: Record<string, unknown>) => page.evaluate(async ({ url, token, patch }) => {
  const h = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const cur = await (await fetch(`${url}/api/settings`, { headers: h })).json()
  await fetch(`${url}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify({ ...cur, ...patch }) })
}, { url: env.url, token: env.token, patch })
const box = (page: Page) => page.locator(`${SHOWN_CHAT} .composer`)

test.beforeEach(async ({ page, env }) => {
  await save(page, env, { composerControls: 'simple' })
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await expect(box(page)).toHaveClass(/cshell-inline/)
})
test.afterEach(async ({ page, env }) => { await save(page, env, { composerControls: 'full' }) })

test('message box: one line with +, the text, the mode, the model and Send; context is in the + menu', async ({ page }, info) => {
  const c = box(page)
  await expect(c.locator('.mode-chip')).toBeVisible()
  await expect(c.locator('.mp-trigger')).toBeVisible()
  await expect(c.locator('.ctx-btn')).toHaveCount(0)
  const [plus, text, send] = [c.getByRole('button', { name: 'Attach files, mode and model' }), c.locator('textarea'), c.getByRole('button', { name: 'Send', exact: true })]
  const at = async () => { const [p, t, s, b] = await Promise.all([plus, text, send, c].map((l) => l.boundingBox())); return { p: p!, t: t!, s: s!, b: b! } }
  const one = await at()
  expect(one.p.x + one.p.width).toBeLessThanOrEqual(one.t.x + 1)
  expect(one.t.x + one.t.width).toBeLessThanOrEqual(one.s.x + 1)
  expect(Math.abs((one.p.y + one.p.height / 2) - (one.s.y + one.s.height / 2))).toBeLessThan(2) // + and Send are level
  expect(Math.abs((one.t.y + one.t.height / 2) - (one.s.y + one.s.height / 2))).toBeLessThan(3) // and so is the text
  expect(one.b.height).toBeLessThan(60)
  await shoot(page, 'chat', info.project.name)

  await text.fill('one\ntwo\nthree\nfour')
  const four = await at()
  expect(four.b.height).toBeGreaterThan(one.b.height + 40) // grows with the text
  expect(Math.abs((four.p.y + four.p.height) - (four.s.y + four.s.height))).toBeLessThan(3) // the buttons stay at the bottom
  await text.fill('')

  await plus.click()
  const menu = page.getByRole('menu').first()
  await expect(menu.getByRole('menuitem', { name: 'Attach files…' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /^Model: / })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /^Context: / })).toBeVisible()
  await menu.getByRole('menuitem', { name: /^Mode: / }).click()
  await expect(page.getByRole('menuitemcheckbox', { name: /Plan first/ })).toBeVisible()
  await shoot(page, 'plus-menu', info.project.name)
  await page.getByRole('menuitemcheckbox', { name: /Plan first/ }).click()
  await expect(c.locator('.mode-chip')).toContainText('Plan')
  await plus.click()
  await page.getByRole('menuitem', { name: /^Mode: / }).click()
  await page.getByRole('menuitemcheckbox', { name: /Plan first/ }).click()
  await expect(c.locator('.mode-chip')).not.toContainText('Plan')
  await expect(c.locator('.mode-chip')).toBeVisible() // the usual mode shows too
})

test('the + menu opens the model picker; the chip shows a model picked for this chat, and the Bot\'s own after a reset', async ({ page }, info) => {
  const c = box(page), plus = c.getByRole('button', { name: 'Attach files, mode and model' })
  await plus.click()
  await page.getByRole('menuitem', { name: /^Model: / }).click()
  const card = page.getByRole('dialog', { name: 'Choose a model' })
  await expect(card).toBeVisible()
  await expect.poll(async () => { const [k, b] = [(await card.boundingBox())!, (await c.boundingBox())!]; return k.y + k.height - b.y }, { message: 'above the box, never over the text (once it has moved in)' }).toBeLessThanOrEqual(1)
  await shoot(page, 'model-picker', info.project.name)
  await card.getByRole('button', { name: 'Cursor CLI' }).click()
  await card.getByRole('option', { selected: false }).first().click()
  await expect(card).toBeHidden()
  await expect(c.locator('.mp-trigger')).toBeVisible()
  await c.locator('.mp-trigger').click()
  await card.getByRole('button', { name: 'Reset to Bot default' }).click()
  await expect(card).toBeHidden()
  await expect(c.locator('.mp-trigger')).toBeVisible()
  await expect(c.locator('.mp-trigger')).not.toHaveAttribute('data-picked')
})

test('Details opens on the Bot; settings, computer and past threads are folded, and Bot settings opens its fold', async ({ page }, info) => {
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await page.keyboard.press('ControlOrMeta+Shift+i')
  const d = page.locator('.stage-item[data-kind="pane"]:not(.kept)').getByRole('region', { name: 'Details', exact: true })
  await expect(d.getByRole('heading', { name: 'Throwaway', level: 2 })).toBeVisible()
  const set = d.locator('[data-fold="settings"] .bd-fold-head')
  await expect(set).toHaveAttribute('aria-expanded', 'false')
  await expect(d.locator('#bot-editor')).toHaveCount(0) // not even mounted
  await expect(d.getByText('Where the browser runs')).toHaveCount(0)
  await shoot(page, 'details', info.project.name)
  await d.getByTestId('details-chat').getByRole('button', { name: 'Bot settings' }).click()
  await expect(set).toHaveAttribute('aria-expanded', 'true')
  await expect(d.locator('#bot-editor')).toBeVisible()
  await d.locator('[data-fold="setup"] .bd-fold-head').click()
  await expect(d.getByText('Where the browser runs')).toBeVisible()
  await shoot(page, 'details-open', info.project.name)
  await d.locator('[data-fold="setup"] .bd-fold-head').click()
  await set.click()
  await expect(d.locator('#bot-editor')).toHaveCount(0)
})
