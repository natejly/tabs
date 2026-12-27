import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openNewTab, setLayout } from '../stage'

// Details opens as an ordinary tab from the Bot's name; no pinned icons; the New tab (⌘T) reaches Library (preview tiles, Show library) and coding (Start coding session, then a thread with a session switcher); ⌘I on a fresh Bot shows a New tab.
test.use({ keys: false })
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/details-tab'
const ENGINES = [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, models: [{ id: 'default', label: 'Default', isDefault: true }] }]
const mkRepo = (name: string) => {
  const d = join(mkdtempSync(join(tmpdir(), 'cc-dat-')), name); mkdirSync(d)
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) execFileSync('git', a, { cwd: d })
  return d
}
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const stubEngines = (page: Page) => page.addInitScript((list) => {
  const orig = window.fetch.bind(window)
  window.fetch = async (input: any, init?: any) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    if (u.pathname === '/api/claude-code/start-engines') return new Response(JSON.stringify({ engines: list }), { status: 200, headers: { 'content-type': 'application/json' } })
    return orig(input, init)
  }
}, ENGINES)
const boot = async (page: Page) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
}
const rail = (page: Page) => page.locator('.top-rail')
const name = (page: Page) => page.locator('.top-rail [data-testid="chat-identity"]')
const detailsTab = (page: Page) => rail(page).locator('.bs-tab[data-kind="pane"]', { hasText: 'Details' })
const stageOn = async (page: Page) => { if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i') }

test('no pins; the Bot name opens Details as a closable tab, once; right-click opens the menu', async ({ page, theme, size }) => {
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${size.width < 1000 ? 900 : 1600}-${theme}`
  await boot(page)
  await stageOn(page)
  await expect(rail(page).locator('[data-pin], .tr-pin')).toHaveCount(0) // no pinned icons at all
  await expect(detailsTab(page)).toHaveCount(0)
  const openDetails = () => size.width < 1000 ? page.keyboard.press('ControlOrMeta+Shift+i') : name(page).click() // a narrow window is Full: the name opens the chat there, ⌘⇧I is Details
  await openDetails()
  await expect(detailsTab(page)).toHaveCount(1)
  await expect(detailsTab(page)).toHaveClass(/\bon\b/)
  await expect(page.locator('.stage-item[data-kind="pane"]:not(.kept)').getByRole('region', { name: 'Details', exact: true })).toBeVisible()
  await expect(detailsTab(page).locator('.bs-ico svg')).toHaveCount(1) // an icon
  await expect(detailsTab(page).getByRole('button', { name: /^Close tab Details/ })).toBeAttached() // a close button
  await page.screenshot({ path: `${SHOTS}/after-${tag}-details-tab.png`, clip: { x: 0, y: 0, width: size.width, height: 90 } })
  await openDetails() // again: focus, never a second tab
  await expect(detailsTab(page)).toHaveCount(1)
  await detailsTab(page).hover()
  await detailsTab(page).getByRole('button', { name: /^Close tab Details/ }).click()
  await expect(detailsTab(page)).toHaveCount(0)
  // the menu: right-click and ArrowDown (no chevron); Start fresh, Bot settings and Details
  await rail(page).getByTestId('chat-identity').first().click({ button: 'right' })
  const menu = page.getByRole('menu').first()
  for (const n of ['Start fresh', 'Bot settings', 'Details']) await expect(menu.getByRole('menuitem', { name: n })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/after-${tag}-pill-menu.png` })
  await page.keyboard.press('Escape')
  await name(page).click({ button: 'right' })
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await name(page).press('ArrowDown')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(detailsTab(page)).toHaveCount(0) // the menu paths never opened it
})

test('with the Stage hidden, the name shows the Stage with Details in front', async ({ page }) => {
  await boot(page)
  await stageOn(page)
  await page.keyboard.press('ControlOrMeta+i') // hide
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'off')
  await name(page).click()
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
  await expect(detailsTab(page)).toHaveClass(/\bon\b/)
  await expect(page.locator('.stage-item[data-kind="pane"]:not(.kept)').getByRole('region', { name: 'Details', exact: true })).toBeVisible()
})

test('⌘I on a fresh Bot shows a New tab, not Details', async ({ page }) => {
  await boot(page)
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'off')
  await page.keyboard.press('ControlOrMeta+i')
  await expect(page.getByTestId('newtab')).toBeVisible()
  await expect(detailsTab(page)).toHaveCount(0)
})

test('Full layout: no Chat tab and no top-left pill; the right-end Bot chip opens the chat and its menu opens Details', async ({ page, size }) => {
  await boot(page)
  await stageOn(page)
  if (size.width > 1000) await setLayout(page, 'full')
  await expect(rail(page)).toHaveAttribute('data-layout', 'full')
  const chat = rail(page).getByTestId('chat-identity')
  await expect(chat).toHaveCount(1)
  await expect(rail(page).locator('.tr-bot').getByTestId('chat-identity')).toHaveCount(1) // the one pill is the chip at the right end
  await expect(rail(page).getByTestId('chat-tab')).toHaveCount(0) // no Chat tab: the Bot chip opens the chat
  await chat.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Details' }).click() // Details stays in the chip's menu
  await expect(detailsTab(page)).toHaveClass(/\bon\b/)
  await chat.click() // the chat is one click away
  if (size.width > 1000) await expect(page.locator('.cs-chat.drawer .cs-chat-in')).toBeVisible()
  else await expect(page.locator('.cs-chat')).toBeVisible()
})

test('New tab: Library as preview tiles with Show library; Computer; no pins', async ({ page, theme, size }) => {
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${size.width < 1000 ? 900 : 1600}-${theme}`
  await boot(page)
  await stageOn(page)
  await openNewTab(page)
  const nt = page.getByTestId('newtab')
  const tiles = nt.getByTestId('ntp-library-item')
  await expect(tiles.first()).toBeVisible({ timeout: 15_000 })
  expect(await tiles.count()).toBeLessThanOrEqual(6)
  await expect(tiles.first().locator('.file-thumb')).toHaveCount(1) // a preview, or the type icon
  await page.screenshot({ path: `${SHOTS}/after-${tag}-newtab.png` })
  // arrows and Enter work on tiles; typing filters
  await nt.getByRole('combobox').fill('notes')
  await expect(nt.getByRole('option').first()).toBeVisible()
  await nt.getByRole('combobox').fill('')
  await nt.getByTestId('ntp-more-library').click() // Show library: the New tab becomes the Library tab
  await expect(rail(page).locator('.bs-tab[data-kind="pane"]', { hasText: 'Library' })).toHaveClass(/\bon\b/)
  await expect(page.locator('.stage-item[data-kind="pane"]:not(.kept)').getByRole('region', { name: 'Library', exact: true })).toBeVisible()
  await expect(page.getByTestId('newtab')).toHaveCount(0)
})

test('Start coding session: the tab becomes the composer, then the thread; the switcher swaps sessions; New session returns to the composer', async ({ page, env, theme, size }) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${size.width < 1000 ? 900 : 1600}-${theme}`
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/after-${tag}-${n}.png` })
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('alpha-app') })
  await stubEngines(page)
  await boot(page)
  await stageOn(page)
  await openNewTab(page)
  await shot('newtab-coding')
  await page.getByTestId('ntp-start-coding').click()
  const ncs = page.getByTestId('sessions-panel').getByTestId('ncs')
  await expect(ncs).toBeVisible()
  await shot('coding-before-start')
  const tabs = rail(page).locator('.bs-tab')
  const before = await tabs.count()
  const front = page.locator('.stage-item:not(.kept)') // a swapped-out session stays mounted, hidden
  await ncs.getByRole('textbox', { name: 'Coding request' }).fill('First task')
  await ncs.getByRole('textbox', { name: 'Coding request' }).press('Enter')
  await expect(front.getByTestId('code-session').locator('.ct-owner .ct-bubble')).toContainText('First task') // the same tab is now the thread
  expect(await tabs.count()).toBe(before)
  await expect(page.locator('.stage-item[data-kind="pane"]:not(.kept)')).toHaveCount(0)
  await shot('coding-after-start')
  // New session: back to the composer in this tab; start a second one
  await front.getByTestId('ct-switcher').click()
  await shot('coding-switcher')
  await page.getByRole('menuitem', { name: 'New session' }).click()
  await expect(ncs).toBeVisible()
  expect(await tabs.count()).toBe(before)
  await ncs.getByRole('textbox', { name: 'Coding request' }).fill('Second task')
  await ncs.getByRole('textbox', { name: 'Coding request' }).press('Enter')
  await expect(front.getByTestId('code-session').locator('.ct-owner .ct-bubble')).toContainText('Second task')
  // switch back to the first
  await front.getByTestId('ct-switcher').click()
  await page.getByRole('menuitemcheckbox', { name: /First task/ }).or(page.getByRole('menuitem', { name: /First task/ })).first().click()
  await expect(front.getByTestId('code-session').locator('.ct-owner .ct-bubble')).toContainText('First task')
  expect(await tabs.count()).toBe(before)
  for (const s of await call(env, 'GET', '/api/claude-code/sessions')) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})
