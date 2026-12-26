import { mkdirSync } from 'node:fs'
import { expect, test, shownChat } from '../fixtures'

// PR 1.8: the Open box (⌘T) gets kind icons, one Computer group (screen, then coding sessions), New coding session, and ⇧↵ open beside.
// The sessions are two `cli` tasks the page's /api/tasks answers with (no real coding agent runs); the box is the fixture's running stub.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/openbox-groups'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const stub = (agentId: string) => {
  const w = window as unknown as { __obStub?: boolean }
  if (w.__obStub) return
  w.__obStub = true
  const orig = window.fetch.bind(window)
  const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
  const task = (id: string, title: string, status: string, cwd: string, startedAt: number) => ({ id: `t-${id}`, agentId, kind: 'cli', title, status, handle: `claude-code:${id}`, cwd, startedAt })
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const path = new URL(url, location.href).pathname
    if (path === '/api/tasks') {
      const real = await (await orig(input, init)).json() as unknown[]
      return json([...real, task('s-run', 'Fix checkout', 'running', '/work/trip-planner', Date.now() - 60_000), task('s-done', 'Fix flaky login test', 'done', '/work/boathouse', Date.now() - 7_200_000)])
    }
    if (path === '/api/coding/terminals') return json([])
    if (path.startsWith('/api/claude-code/sessions')) return json(path === '/api/claude-code/sessions' ? [] : {})
    if (/^\/api\/coding\/terminals\/[^/]+\/term$/.test(path)) return json({ text: '', next: 0, reset: false, source: 'log' })
    return orig(input, init)
  }
}

// ⌘T is the New tab now (feat/newtab-wiring); the overlay only opens from a page's address. The rows model is shared and the New tab test below covers the groups, icons and pick modes.
test.fixme('Open box: kind icons, Computer group, Enter opens a session, ⇧↵ opens beside, an open one is switched to, New coding session prefills', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = async (n: string) => { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${n}-${theme}.png` }) }
  await page.addInitScript(stub, env.throwaway)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await expect(page.locator('.cs-chat')).toBeVisible()

  const box = page.getByRole('dialog', { name: 'Open' })
  const field = box.getByRole('combobox')
  const opts = box.getByRole('option')
  const icons = '.ob-ico[data-kind] svg, .ob-ico[data-kind] img'

  // Empty: the four actions, the Computer group (screen, then running first), every row with a 16px kind icon and a type hint.
  await page.keyboard.press(`${MOD}+t`)
  await expect(field).toBeFocused()
  await expect(opts.nth(3)).toContainText('New coding session')
  await expect(box.locator('.ob-head', { hasText: 'Computer' })).toBeVisible()
  await expect(opts.filter({ hasText: "'s computer" })).toHaveCount(1)
  await expect(opts.filter({ hasText: 'Fix checkout' })).toContainText('running')
  const n = await opts.count()
  await expect(box.locator('.ob-row .ob-ico[data-kind]')).toHaveCount(n)
  await expect(box.locator('.ob-row .ob-ico[data-kind]').first().locator('svg')).toHaveAttribute('width', '16')
  expect(await box.locator(`.ob-row ${icons}`.replace(', ', ', .ob-row ')).count()).toBeGreaterThanOrEqual(n)
  const kinds = await box.locator('.ob-ico[data-kind]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.kind))
  expect(kinds).toEqual(expect.arrayContaining(['page', 'file', 'doc', 'code', 'computer']))
  await expect(box.locator('.ob-hint').first()).toBeVisible()
  const order = await opts.allInnerTexts()
  const iRun = order.findIndex((t) => t.includes('Fix checkout')), iDone = order.findIndex((t) => t.includes('Fix flaky')), iScreen = order.findIndex((t) => t.includes("'s computer"))
  expect(iScreen).toBeLessThan(iRun); expect(iRun).toBeLessThan(iDone)
  await expect(box.locator('.omni-foot')).toContainText('beside')
  await shot('empty')

  // Typeahead filters every group; arrow keys cross groups.
  await field.fill('fix')
  await expect(opts.filter({ hasText: 'Fix checkout' })).toBeVisible()
  await expect(opts.filter({ hasText: 'Fix flaky login test' })).toBeVisible()
  await expect(opts.filter({ hasText: "'s computer" })).toHaveCount(0)
  await shot('typed')
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown')
  await expect(box.locator('[aria-selected="true"]')).toContainText('Fix flaky')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Tab') // Tab jumps to the next group; focus stays in the field
  await expect(field).toBeFocused()
  await expect(box.locator('[aria-selected="true"]')).not.toContainText('Fix checkout')
  await page.keyboard.press('Shift+Tab')
  await expect(box.locator('[aria-selected="true"]')).toContainText('Fix checkout')

  // Enter opens the session (a viewer item today).
  await field.fill('checkout')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(box).toBeHidden()
  await expect(page.locator('.stage-item[data-kind="viewer"]')).toHaveCount(1)

  // ⇧↵ opens the next one beside it.
  await page.keyboard.press(`${MOD}+t`)
  await field.fill('flaky')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Shift+Enter')
  await expect(page.locator('.stage-item.split')).toHaveCount(2)
  await expect(page.locator('.stage-item[data-kind="viewer"]')).toHaveCount(2)

  // Already open: Enter switches to it, no third item.
  await page.keyboard.press(`${MOD}+t`)
  await field.fill('checkout')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(box).toBeHidden()
  await expect(page.locator('.stage-item[data-kind="viewer"]')).toHaveCount(2)
  await expect(page.locator('.stage-item.focused')).toHaveCount(1)
  await shot('opened')

  // New coding session: the composer gets the starter and focus; nothing is sent.
  const sent = await (await fetch(`${env.url}/api/agents/${env.throwaway}/transcript`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { entries: unknown[] }
  await page.keyboard.press(`${MOD}+t`)
  await opts.filter({ hasText: 'New coding session' }).click()
  await expect(box).toBeHidden()
  const composer = shownChat(page).box
  await expect(composer).toHaveValue('Start a coding session in trip-planner: ')
  await expect(composer).toBeFocused()
  await page.waitForTimeout(800)
  await expect(composer).toHaveValue('Start a coding session in trip-planner: ')
  const after = await (await fetch(`${env.url}/api/agents/${env.throwaway}/transcript`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { entries: unknown[] }
  expect(after.entries.length).toBe(sent.entries.length)
  await composer.fill('')
})

test('New tab page: groups, sentence-case headings, layout, keys, pick modes, Esc', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = async (n: string) => { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-newtab-${n}-${theme}.png` }) }
  // Tab jumps between groups, so the fixture needs two with rows: a Library file besides the Computer sessions.
  await fetch(`${env.url}/api/files`, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ agentId: env.throwaway, name: 'tab-jump.md', text: '# a' }) })
  await page.addInitScript(stub, env.throwaway)
  await page.evaluate((id) => { location.hash = `#newtab-harness=${id}` }, env.throwaway)
  await page.reload()
  const root = page.getByTestId('newtab')
  const field = root.getByRole('combobox')
  const log = async () => (await page.getByTestId('newtab-log').textContent()) ?? ''
  const sel = root.locator('[aria-selected="true"]')
  await expect(root).toBeVisible()
  await expect(field).toBeFocused()
  await expect(field).toHaveAttribute('placeholder', /^Search .* or type a URL$/)

  // Empty (no Chrome import in the fixture): the Bot's tiles, then cards for what there is: Running now, Library. An empty Favorites is not shown. Sentence case, no uppercase transform.
  await expect(root.locator('.ntp-head h3', { hasText: 'Running now' })).toBeVisible()
  await expect(root.locator('.ntp-head h3', { hasText: 'Library' })).toBeVisible()
  await expect(root.locator('.ntp-head h3', { hasText: 'Bookmarks' })).toHaveCount(0)
  await expect(root.locator('.ntp-head h3', { hasText: 'Favorites' })).toHaveCount(0)
  for (const h of await root.locator('.ntp-head h3').all()) expect(await h.evaluate((e) => getComputedStyle(e).textTransform)).toBe('none')
  await expect(root.locator('.ntp-head-btn', { hasText: 'Library' })).toBeVisible()
  await expect(root.getByRole('region', { name: 'Running now' }).getByRole('option', { name: /Fix checkout/ })).toContainText('Running') // the right-hand word (#958); the spinner is its icon
  await expect(root.getByRole('option', { name: /Fix flaky login test/ })).toHaveCount(0) // a finished session is history
  await expect(root.getByTestId('ntp-start-coding')).toBeVisible() // the coding composer moved to the Sessions panel; it is a tile
  const kinds = await root.locator('[data-kind]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.kind))
  expect(kinds).toEqual(expect.arrayContaining(['code', 'computer']))
  for (const ico of await root.locator('.ntp-ico svg').all()) expect(await ico.getAttribute('width')).toBe('16')
  await shot('empty')

  // Layout: the column is capped at 600 and centred.
  const col = (await root.locator('.ntp-col').boundingBox())!, outer = (await root.boundingBox())!
  expect(col.width).toBeLessThanOrEqual(600.5)
  expect(Math.abs((col.x - outer.x) - (outer.x + outer.width - col.x - col.width))).toBeLessThan(24) // scrollbar aside

  // Keys, empty box: nothing is chosen until an arrow; arrows then choose and focus stays in the field.
  await expect(sel).toHaveCount(0)
  await page.keyboard.press('ArrowDown')
  await expect(sel).toHaveCount(1)
  const first = await sel.innerText()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => sel.innerText()).not.toBe(first)
  await expect(field).toBeFocused()

  // Keys, typed: Tab jumps to the first row of the next group and ⇧Tab back; focus stays in the field.
  await field.fill('fix')
  const groupOfSel = () => sel.evaluate((e) => e.closest('section')?.getAttribute('aria-label'))
  const g1 = await groupOfSel()
  await page.keyboard.press('Tab')
  await expect(field).toBeFocused()
  expect(await groupOfSel()).not.toBe(g1)
  await page.keyboard.press('Shift+Tab')
  expect(await groupOfSel()).toBe(g1)

  // Typed: what Enter does leads with no heading, matches narrow every group. Enter / ⇧↵ / ⌥↵ pick in three modes.
  await field.fill('fix')
  await expect(sel).toHaveCount(1)
  await expect(root.locator('.ab-drop [role="option"]').first()).toHaveAttribute('aria-selected', 'true')
  await expect(root.locator('.ab-drop .ntp-head h3', { hasText: /^Go$/ })).toHaveCount(0)
  await expect(root.getByRole('option', { name: /Fix flaky login test/ })).toBeVisible()
  await expect(root.getByRole('option', { name: /New coding session/ })).toHaveCount(0)
  await expect(root.locator('.ab-drop .ntp-head h3', { hasText: 'Computer' })).toBeVisible()
  await shot('typed')
  const toFix = async () => { for (let i = 0; i < 12 && !/Fix checkout/.test(await sel.innerText()); i++) await page.keyboard.press('ArrowDown') }
  await toFix(); await page.keyboard.press('Enter')
  expect(await log()).toContain('open item s-run')
  await toFix(); await page.keyboard.press('Shift+Enter')
  expect(await log()).toContain('beside item s-run')
  await toFix(); await page.keyboard.press('Alt+Enter')
  expect(await log()).toContain('background item s-run')
  await expect(field).toHaveValue('fix') // beside and background leave the page as it was
  await field.fill('example.com'); await field.press('Delete'); await page.keyboard.press('Enter')
  expect(await log()).toContain('open web https://example.com/')

  // Esc: clear the text first, then close the tab.
  await page.keyboard.press('Escape')
  await expect(field).toHaveValue('')
  expect(await log()).not.toContain('close')
  await page.keyboard.press('Escape')
  expect(await log()).toContain('close')

  // New coding session hands the caller a request to open the Sessions composer; the page never starts anything itself.
  await root.getByTestId('ntp-start-coding').click()
  expect(await log()).toContain('open compose')
  await page.evaluate(() => { location.hash = '' })
  await page.reload()
})
