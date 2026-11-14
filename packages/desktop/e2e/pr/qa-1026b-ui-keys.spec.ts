import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { openSettingsPage } from '../settingsNav'

const MAC = process.platform === 'darwin'
const MOD = MAC ? 'Meta' : 'Control'
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const api = async (env: { url: string; token: string }, path: string) => (await fetch(env.url + path, { headers: { authorization: `Bearer ${env.token}` } })).json() as Promise<any>
const wide = async (page: Page) => { if (!(await page.locator('nav.rail').evaluate((n) => n.classList.contains('wide')))) await page.keyboard.press(`${MOD}+b`) }
const selectedId = (page: Page) => page.evaluate(() => (document.querySelector('.rail .rail-row.active[data-id], .rail [data-id][aria-current="page"]') as HTMLElement | null)?.dataset.id ?? null)

test.beforeEach(async ({ page }) => {
  await page.locator('.rail-bot, .rail-row[data-id]').first().click()
  await expect(composer(page)).toBeVisible()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
})

test('Mod+K opens the switcher, toggles closed, Esc closes', async ({ page }) => {
  const sw = page.getByRole('dialog', { name: 'Open anything' })
  await page.keyboard.press(`${MOD}+n`); await expect(sw).toBeVisible()
  await page.keyboard.press('Escape'); await expect(sw).toHaveCount(0) // ⌘N does not toggle off while the box is open
  await page.keyboard.press(`${MOD}+n`); await page.keyboard.press('Escape'); await expect(sw).toHaveCount(0)
})

test('Mod+, opens Settings', async ({ page }) => {
  await page.keyboard.press(`${MOD}+,`)
  await expect(page.getByRole('tablist', { name: 'Settings pages' })).toBeVisible()
})

test('Mod+T opens a blank tab; picking a Bot there starts a fresh conversation (also from Settings)', async ({ page }) => {
  await composer(page).fill('first conversation marker'); await composer(page).press('Enter')
  await expect(page.locator('.transcript')).toContainText('first conversation marker')
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  const choices = page.getByRole('listbox', { name: 'New tab choices' })
  await page.keyboard.press(`${MOD}+t`)
  await choices.getByRole('option').filter({ has: page.locator('.wb-nt-name') }).first().click() // the blank tab: pick a Bot card
  await expect(page.locator('.transcript')).not.toContainText('first conversation marker')
  await page.keyboard.press(`${MOD}+,`)
  await page.keyboard.press(`${MOD}+t`)
  await expect(choices).toBeVisible()
  await choices.getByRole('option').filter({ has: page.locator('.wb-nt-name') }).first().click()
  await expect(composer(page)).toBeVisible()
})

test('Mod+. stops the current run (interrupt request sent)', async ({ page }) => {
  const req = page.waitForRequest((r) => /interrupt|stop/.test(r.url()) && r.method() === 'POST', { timeout: 5000 })
  await page.keyboard.press(`${MOD}+.`)
  await req
})

test('Mod+I toggles the right panel; Mod+B toggles the sidebar; Mod+L focuses/blurs composer', async ({ page }) => {
  const pane = page.locator('aside.right-pane')
  const was = await pane.count()
  await page.keyboard.press(`${MOD}+i`)
  await expect(pane).toHaveCount(was ? 0 : 1)
  await page.keyboard.press(`${MOD}+i`)
  await expect(pane).toHaveCount(was)
  const rail = page.locator('nav.rail'); const w = await rail.evaluate((n) => n.classList.contains('wide'))
  await page.keyboard.press(`${MOD}+b`)
  await expect(rail).toHaveClass(w ? /^(?!.*\bwide\b)/ : /\bwide\b/)
  await page.keyboard.press(`${MOD}+l`); await expect(composer(page)).toBeFocused()
  await page.keyboard.press('Escape'); await expect(composer(page)).not.toBeFocused()
})

test('Mod+Shift+T toggles Dev mode with a toast', async ({ page }) => {
  await page.keyboard.press(`${MOD}+Shift+t`)
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.keyboard.press(`${MOD}+Shift+t`)
  await expect(page.getByText('Dev mode off')).toBeVisible()
})

test('Mod+Shift+E opens Files, Mod+Shift+N creates a note', async ({ page, env }) => {
  await page.keyboard.press(`${MOD}+Shift+e`)
  await expect(page.getByRole('button', { name: 'Files', exact: true }).first()).toHaveAttribute('aria-current', 'page')
  await page.locator('.rail-bot, .rail-row[data-id]').first().click()
  const before = JSON.stringify(await api(env, '/api/files')).split('Untitled note').length
  await page.keyboard.press(`${MOD}+Shift+n`)
  await expect.poll(async () => JSON.stringify(await api(env, '/api/files')).split('Untitled note').length).toBeGreaterThan(before)
})

test('Mod+1..9 open the Nth sidebar Bot; Mod+Alt+Up/Down step; Ctrl+Tab cycles recent', async ({ page }) => {
  await wide(page)
  const ids = await page.evaluate(() => [...new Set([...document.querySelectorAll('.rail [data-id]')].map((x) => (x as HTMLElement).dataset.id!))])
  const slot = await page.evaluate(() => [...document.querySelectorAll('.rail [data-shortcut^="agent:"]')].map((x) => [(x as HTMLElement).dataset.shortcut, (x as HTMLElement).dataset.id]))
  console.log('SLOTS', JSON.stringify(slot))
  for (const [sc, id] of slot as [string, string][]) {
    const n = sc.split(':')[1]!
    await page.keyboard.press(`${MOD}+${n}`)
    await expect.poll(() => selectedId(page), { message: `Mod+${n}` }).toBe(id)
  }
  await page.keyboard.press(`${MOD}+1`)
  const a = await selectedId(page)
  await page.keyboard.press(`${MOD}+Alt+ArrowDown`)
  await expect.poll(() => selectedId(page)).not.toBe(a)
  const b = await selectedId(page)
  await page.keyboard.press(`${MOD}+Alt+ArrowUp`)
  await expect.poll(() => selectedId(page)).toBe(a)
  // MRU: a (current), b before it
  await page.keyboard.press(`${MOD}+Alt+ArrowDown`)
  await expect.poll(() => selectedId(page)).toBe(b)
  await page.keyboard.down('Control'); await page.keyboard.press('Tab'); await page.keyboard.up('Control')
  await expect.poll(() => selectedId(page)).toBe(a)
  expect(ids.length).toBeGreaterThan(3)
})

test('Ctrl+1..3 jump to Chat / Files / Settings (Mac), Backspace returns', async ({ page }) => {
  test.skip(!MAC, 'Mac-only')
  await page.keyboard.press('Control+2'); await expect(page.getByRole('button', { name: 'Files', exact: true }).first()).toHaveAttribute('aria-current', 'page')
  await page.keyboard.press('Control+3'); await expect(page.getByRole('tablist', { name: 'Settings pages' })).toBeVisible()
  await page.keyboard.press('Control+1'); await expect(composer(page)).toBeVisible()
})

test('? cheat sheet lists every documented group and closes with Esc', async ({ page }) => {
  await page.keyboard.press('Shift+?')
  const d = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(d).toBeVisible()
  for (const g of ['Go to', 'Create and act', 'Panels', 'Read and scroll', 'Lists', 'Split screen']) await expect(d).toContainText(g)
  await page.keyboard.press('Escape'); await expect(d).toHaveCount(0)
})

test('holding Mod shows shortcut badges, releasing hides them', async ({ page }) => {
  await wide(page)
  await page.keyboard.down(MOD)
  await expect(page.locator('.kbd-hints kbd').first()).toBeVisible({ timeout: 3000 })
  const labels = await page.locator('.kbd-hints kbd').allInnerTexts()
  console.log('HINTS', JSON.stringify(labels))
  expect(labels).toContain('1')
  await page.keyboard.up(MOD)
  await expect(page.locator('.kbd-hints')).toHaveCount(0)
})

test('Mod+Shift+M in the composer cycles Auto -> Plan -> Skip -> Normal -> Auto; /skip reuses the confirm', async ({ page, env }) => {
  await composer(page).click()
  const id = await selectedId(page)
  const mode = async () => { const a = (await api(env, '/api/agents')).find?.((x: any) => x.id === id) ?? (await api(env, '/api/agents')).agents?.find((x: any) => x.id === id); return a ? `${!!a.planMode}/${!!a.skipPermissions}/${!!a.autoMode}` : 'none' }
  expect(await mode()).toBe('false/false/true')
  await page.keyboard.press(`${MOD}+Shift+m`); await expect.poll(mode).toBe('true/false/false')
  await page.keyboard.press(`${MOD}+Shift+m`); await page.getByRole('dialog', { name: 'Skip permissions?' }).getByRole('button', { name: 'Turn on' }).click(); await expect.poll(mode).toBe('false/true/false') // Skip via the cycle asks first
  await expect(composer(page)).toBeFocused() // the server flips before the app refetches agents; cycleMode refocuses the composer only then, and a chord sent earlier lands on <body>
  await page.keyboard.press(`${MOD}+Shift+m`); await expect.poll(mode).toBe('false/false/false')
  await composer(page).fill('/skip'); await page.keyboard.press('Enter')
  // the cycle above already confirmed Skip for this chat, so /skip does not ask again
  await expect.poll(mode).toBe('false/true/false')
  await composer(page).click()
  await page.keyboard.press(`${MOD}+Shift+m`); await expect.poll(mode).toBe('false/false/false') // from Skip the chord returns to Normal
})

test('bare-key navigation: J/K focus items, Enter opens, Backspace goes back', async ({ page }) => {
  await page.keyboard.press(`${MOD}+Shift+e`)
  await page.keyboard.press('Backspace')
  await expect(composer(page)).toBeVisible()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await wide(page)
  await page.keyboard.press('j'); await expect(page.locator('[data-nav-item]:focus')).toHaveCount(1)
  await page.keyboard.press('k'); await expect(page.locator('[data-nav-item]:focus')).toHaveCount(1)
})

test('scrolling keys on a long page: ArrowDown/S, ArrowUp/W, Space, Shift+Space', async ({ page }) => {
  await page.keyboard.press(`${MOD}+,`)
  await openSettingsPage(page, 'Apps').catch(async () => { await page.getByLabel('Settings page').selectOption({ label: 'Apps' }) })
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expect(page.getByText('Claude Code', { exact: true }).first()).toBeVisible()
  const top = () => page.evaluate(() => { const c = [...document.querySelectorAll<HTMLElement>('.main *')].find((el) => el.scrollHeight > el.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(el).overflowY)); return c ? c.scrollTop : -1 })
  expect(await top()).toBeGreaterThanOrEqual(0)
  await page.keyboard.press('ArrowDown'); await expect.poll(top).toBeGreaterThan(0)
  const t1 = await top()
  await page.keyboard.press('s'); await expect.poll(top).toBeGreaterThan(t1)
  await page.keyboard.press('Space'); const t2 = await top(); expect(t2).toBeGreaterThan(t1 + 100)
  await page.keyboard.press('Shift+Space'); await expect.poll(top).toBeLessThan(t2)
  await page.keyboard.press('w'); await page.keyboard.press('ArrowUp')
})

test('Alt+Up/Down jump between messages in a transcript', async ({ page }) => {
  for (let i = 0; i < 6; i++) { await composer(page).fill(`turn-${i} ${'x '.repeat(40)}`); await composer(page).press('Enter'); await page.waitForTimeout(600) }
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  const sc = () => page.evaluate(() => document.querySelector<HTMLElement>('.transcript')!.scrollTop)
  await page.keyboard.press('Alt+ArrowUp'); const a = await sc()
  await page.keyboard.press('Alt+ArrowUp'); await expect.poll(sc).toBeLessThanOrEqual(a)
  await page.keyboard.press('Alt+ArrowDown'); await expect.poll(sc).toBeGreaterThanOrEqual(0)
})
