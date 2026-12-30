import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, SHOWN_CHAT } from '../fixtures'
import { openBotEditor, openBotSettings } from '../settingsNav'
import { shotPath } from '../shot'

// Bot settings with Permissions and Model tabs, the mode always in the message box, and the panel flush with the window.
type Env = { url: string; token: string; throwaway: string; fakeScript: string }
const shoot = async (page: Page, name: string, project: string) => { const p = shotPath('bot-settings-permissions', `${name}-${project}.png`); mkdirSync(dirname(p), { recursive: true }); await page.screenshot({ path: p }) }
const api = async (env: Env, method: string, path: string, body?: unknown) => (await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>
const bot = async (env: Env) => (await api(env, 'GET', '/api/agents')).find((a: any) => a.id === env.throwaway)
const box = (page: Page) => page.getByTestId('bot-settings')
const mode = (page: Page, name: string) => box(page).getByRole('radiogroup', { name: 'Permission mode' }).getByRole('radio', { name, exact: true })
const boxLayout = async (env: Env, composerControls: 'simple' | 'full') => api(env, 'PUT', '/api/settings', { ...(await api(env, 'GET', '/api/settings')), composerControls })

test.beforeEach(async ({ page, env }) => {
  await api(env, 'PATCH', `/api/agents/${env.throwaway}`, { autonomy: 'careful', autoMode: false, skipPermissions: false, planMode: false, lasting: true })
  await boxLayout(env, 'simple')
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
})
test.afterEach(async ({ env }) => { await boxLayout(env, 'full') })

test('the list is the Bot\'s own mode; a chat that differs says so and can follow it', async ({ page, env }, info) => {
  const chip = page.locator(`${SHOWN_CHAT} .composer .mode-chip`)
  await expect(chip, 'the usual mode shows too').toHaveText('Ask first')
  await chip.click()
  await page.getByRole('menuitemcheckbox', { name: /^Auto/ }).click()
  await expect.poll(async () => (await bot(env)).autonomy).toBe('balanced')

  await openBotEditor(page, env.throwaway, 'Permissions')
  await expect(mode(page, 'Ask first')).toBeChecked()
  await expect(box(page).getByText('This chat is set to Auto. New chats start with Ask first.')).toBeVisible()
  await shoot(page, 'chat-differs', info.project.name)
  await box(page).getByRole('button', { name: 'Use Ask first here too' }).click()
  await expect.poll(async () => { const b = await bot(env); return [b.autonomy, b.autonomyBase] }).toEqual(['careful', 'careful'])
  await expect(box(page).getByRole('button', { name: /here too$/ })).toHaveCount(0)

  // For every chat, so it asks; Cancel leaves the list as it was.
  await mode(page, 'Act on its own').click()
  await page.getByRole('dialog', { name: 'Act on its own?' }).getByRole('button', { name: 'Cancel' }).click()
  await expect(mode(page, 'Ask first')).toBeChecked()
  await mode(page, 'Act on its own').click()
  await page.getByRole('dialog', { name: 'Act on its own?' }).getByRole('button', { name: 'Turn on', exact: true }).click()
  await expect(mode(page, 'Act on its own')).toBeChecked()
  await expect.poll(async () => { const b = await bot(env); return [b.autonomy, b.autonomyBase] }).toEqual(['high', 'high'])
})

test('Model saves each pick at once, and a refused one goes back', async ({ page, env }) => {
  await openBotEditor(page, env.throwaway, 'Model')
  const ambition = box(page).getByRole('combobox', { name: 'Ambition' })
  await expect(box(page).getByRole('button', { name: 'Save', exact: true })).toHaveCount(0)
  await ambition.selectOption('normal')
  await expect.poll(async () => (await bot(env)).ambition).toBe('normal')
  await expect(ambition).toHaveValue('normal')
  await page.route(new RegExp(`/api/agents/${env.throwaway}$`), (r) => (r.request().method() === 'PATCH' ? r.fulfill({ status: 400, json: { error: 'Not today' } }) : r.fallback()))
  test.info().annotations.push({ type: 'allow-console-error', description: 'status of 400' })
  await ambition.selectOption('off')
  await expect(box(page).getByRole('alert')).toContainText('Not today')
  await expect(ambition).toHaveValue('normal')
  await page.unroute(new RegExp(`/api/agents/${env.throwaway}$`))
})

test('Settings search opens the Permissions tab, and another tab keeps the panel where it is', async ({ page }) => {
  await openBotSettings(page, 'permissions')
  await expect(box(page).getByRole('tab', { name: 'Permissions', exact: true })).toHaveAttribute('aria-selected', 'true')
  const tabs = box(page).getByRole('tablist', { name: 'Bot sections' }), y = async () => Math.round((await tabs.boundingBox())!.y)
  await box(page).getByRole('tab', { name: 'General', exact: true }).click()
  await page.locator('.stage-panel').filter({ visible: true }).evaluate((e) => { e.scrollTop = e.querySelector('#bot-settings')!.getBoundingClientRect().top - e.getBoundingClientRect().top + e.scrollTop })
  const at = await y()
  for (const name of ['Permissions', 'Model', 'Proactivity', 'Memory']) {
    await box(page).getByRole('tab', { name, exact: true }).click()
    await expect.poll(y, { message: name }).toBe(at)
  }
})

test('the panel is square and flush: with the sidebar, the window\'s right and bottom edge, and the left one with the sidebar hidden', async ({ page }, info) => {
  const edges = () => page.locator('main.main').evaluate((e) => { const r = e.getBoundingClientRect(); return { right: Math.round(innerWidth - r.right), bottom: Math.round(innerHeight - r.bottom) } })
  await expect.poll(edges).toEqual({ right: 0, bottom: 0 })
  const gap = () => page.evaluate(() => { const rail = document.querySelector('.rail')!, main = document.querySelector('main.main')!; return document.documentElement.hasAttribute('data-rail-sheet') ? 0 : Math.round(main.getBoundingClientRect().left - rail.getBoundingClientRect().right) })
  await expect.poll(gap, 'no gap beside the sidebar').toBe(0)
  for (const sel of ['main.main', '.cs-chat']) expect(await page.locator(sel).first().evaluate((e) => getComputedStyle(e).borderRadius), sel).toBe('0px')
  await shoot(page, 'edges', info.project.name)
  await page.evaluate(() => document.documentElement.setAttribute('data-rail-hidden', ''))
  await expect.poll(() => page.locator('main.main').evaluate((e) => Math.round(e.getBoundingClientRect().left))).toBe(0)
  await page.evaluate(() => document.documentElement.removeAttribute('data-rail-hidden'))
})

test('Permissions and Model wait behind Advanced, and the choice is remembered', async ({ page, env }, info) => {
  await page.evaluate(() => localStorage.removeItem('tabs.botSettings.advanced'))
  await openBotEditor(page, env.throwaway)
  const tab = (name: string) => box(page).getByRole('tab', { name, exact: true })
  await expect(tab('Permissions')).toHaveCount(0)
  await expect(tab('Model')).toHaveCount(0)
  await shoot(page, 'advanced-off', info.project.name)
  await box(page).getByRole('button', { name: 'Advanced', exact: true }).click()
  await tab('Model').click()
  await shoot(page, 'advanced-on', info.project.name)

  await page.reload()
  await page.locator('.rail').waitFor()
  await openBotEditor(page, env.throwaway)
  await expect(tab('Permissions')).toBeVisible()
  await tab('Permissions').click()
  await box(page).getByRole('button', { name: 'Hide advanced', exact: true }).click()
  await expect(tab('Permissions')).toHaveCount(0)
  await expect(tab('General'), 'not left on a tab that is gone').toHaveAttribute('aria-selected', 'true')
})

test('a permission card opens that Bot\'s Permissions, Advanced or not, and still waits for its answer', async ({ page, env }, info) => {
  await page.evaluate(() => localStorage.removeItem('tabs.botSettings.advanced'))
  const script = readFileSync(env.fakeScript, 'utf8'), settings = await api(env, 'GET', '/api/settings')
  writeFileSync(env.fakeScript, JSON.stringify({ 'bsp shell': { match: 'bsp shell', tool: 'box_shell', input: { command: 'echo hi' } } }))
  await api(env, 'PUT', '/api/settings', { ...settings, assistant: { ...settings.assistant, decide: false }, approvalModes: { ...settings.approvalModes, box_shell: 'needs-approval' } })
  try {
    await api(env, 'POST', '/api/sendPrompt', { agentId: env.throwaway, messageId: crypto.randomUUID(), text: 'bsp shell' })
    const card = page.locator('.approval.pending')
    await expect(card).toBeVisible()
    await shoot(page, 'card', info.project.name)
    // Liquid Glass gives the card its corners and edge; with it off the card is the flat one with the bar.
    const look = () => card.evaluate((e) => { const c = getComputedStyle(e); return { radius: c.borderTopLeftRadius, edge: c.boxShadow !== 'none', bar: /linear-gradient\(.*\).*linear-gradient|3px/.test(c.backgroundImage + c.backgroundSize) } })
    expect(await look()).toEqual({ radius: '18px', edge: true, bar: false })
    await page.evaluate(() => document.documentElement.classList.remove('glass'))
    expect(await look()).toEqual({ radius: '10px', edge: false, bar: true })
    await page.evaluate(() => document.documentElement.classList.add('glass'))
    await card.getByRole('button', { name: 'Change permissions', exact: true }).click()
    await expect(box(page).getByRole('tab', { name: 'Permissions', exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(mode(page, 'Ask first')).toBeChecked()
    await shoot(page, 'card-permissions', info.project.name)
    expect((await api(env, 'GET', '/api/approvals')).length, 'looking at the settings answers nothing').toBe(1)
  } finally {
    for (const a of await api(env, 'GET', '/api/approvals')) await api(env, 'POST', `/api/approvals/${a.approvalId}/resolve`, { resolution: 'deny', actionHash: a.actionHash })
    writeFileSync(env.fakeScript, script)
    await api(env, 'PUT', '/api/settings', settings)
  }
})

test('opening the settings scrolls the panel only, never the window sideways', async ({ page, env }) => {
  await page.evaluate(() => {
    const w = window as unknown as { railLeft: number }, rail = document.querySelector('.rail')!
    w.railLeft = rail.getBoundingClientRect().left
    const from = w.railLeft, tick = () => { w.railLeft = Math.min(w.railLeft, rail.getBoundingClientRect().left - from); requestAnimationFrame(tick) }
    w.railLeft = 0
    tick()
  })
  await openBotSettings(page, 'permissions')
  await expect(box(page).getByRole('tab', { name: 'Permissions', exact: true })).toBeInViewport()
  await expect(mode(page, 'Ask first')).toBeInViewport()
  expect(await page.evaluate(() => (window as unknown as { railLeft: number }).railLeft)).toBe(0)
})
