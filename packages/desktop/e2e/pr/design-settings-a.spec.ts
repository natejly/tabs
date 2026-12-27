import type { Page } from '@playwright/test'
import { expect, setMainSize, stubApi, test } from '../fixtures'
import { devOn } from '../devMode'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// Settings pages: names and choices are read whole, nothing covers anything, columns line up, and what deletes asks first.

const shot = (page: Page, name: string, info: { project: { name: string } }) => page.screenshot({ path: shotPath('design-settings-a', `${name}-${info.project.name}.png`) })
const row = (page: Page, id: string) => page.locator(`.settings-page [data-setting="${id}"]`).first()

async function put(env: { url: string; token: string }, patch: object) {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const s = await (await fetch(`${env.url}/api/settings`, { headers: h })).json()
  const r = await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify({ ...s, ...patch }) })
  if (!r.ok) throw new Error(`settings ${r.status}`)
}

/** Dropdowns on the page whose chosen words are wider than the room beside the arrow. */
const cutChoices = (page: Page) => page.evaluate(() => {
  const ctx = document.createElement('canvas').getContext('2d')!
  const natives = [...document.querySelectorAll<HTMLSelectElement>('.settings-page select:not(.set-select)')].filter((e) => e.offsetParent).flatMap((e) => {
    const s = getComputedStyle(e), room = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)
    ctx.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`
    const text = e.selectedOptions[0]?.text ?? ''
    return ctx.measureText(text).width > room + 1 ? [text] : []
  })
  const ours = [...document.querySelectorAll<HTMLElement>('.settings-page .ui-field-text')].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent!)
  return [...natives, ...ours]
})

test('search results show the whole name and its page on one line', async ({ page }, info) => {
  await devOn(page)
  await openSettingsPage(page, 'general')
  const box = page.getByRole('combobox', { name: 'Search settings' })
  for (const q of ['permission', 'theme', 'model', 'session', 'browser', 'default', 'limit', 'key']) {
    await box.fill(q)
    await expect(page.locator('.set-search-list [role=option]').first()).toBeVisible()
    const bad = await page.locator('.set-search-list').evaluate((list) => [...list.querySelectorAll('[role=option]')].filter((o) => {
      const [name, where] = [...o.children] as [HTMLElement, HTMLElement]
      const r = o.getBoundingClientRect(), l = list.getBoundingClientRect()
      return name.scrollWidth > name.clientWidth + 1 || where.getBoundingClientRect().height > 24 || where.getBoundingClientRect().right > r.right || l.width - r.width > 16
    }).map((o) => o.textContent))
    expect(bad, q).toEqual([])
  }
  await box.fill('permission')
  await shot(page, 'search', info)
})

test('a page opened from search shows its place in the list, and the panel itself does not move', async ({ page, env, size }, info) => {
  await setMainSize(env.app, page, 900, 600)
  try {
    await devOn(page)
    await openSettingsPage(page, 'general')
    const box = page.getByRole('combobox', { name: 'Search settings' })
    await box.fill('server log')
    await page.locator('.set-search-list [role=option]', { hasText: 'Server & logs' }).first().click()
    const seen = () => page.evaluate(() => {
      const m = document.querySelector('.settings-modal')!, tab = document.querySelector('.set-nav [aria-selected=true]')!.getBoundingClientRect(), nav = document.querySelector('.set-nav')!.getBoundingClientRect()
      return { scrolled: m.scrollTop, spill: m.scrollHeight - m.clientHeight, inView: tab.top >= nav.top - 1 && tab.bottom <= nav.bottom + 1, inWindow: m.getBoundingClientRect().top >= 0 && m.getBoundingClientRect().bottom <= innerHeight }
    })
    await expect.poll(seen).toEqual({ scrolled: 0, spill: 0, inView: true, inWindow: true })
    await shot(page, 'nav-short-window', info)
  } finally { await setMainSize(env.app, page, size.width, size.height) }
})

test('Coding: the row layout names are readable, its choices line up, and Linked servers is a group like the others', async ({ page }, info) => {
  await devOn(page)
  await openSettingsPage(page, 'coding/sessions')
  await page.locator('.row-layout [data-item]').first().scrollIntoViewIfNeeded()
  const rows = await page.locator('.row-layout [data-item]').evaluateAll((els) => els.map((e) => {
    const name = e.firstElementChild as HTMLElement, line = e.querySelector('[aria-label$=" line"]')!.getBoundingClientRect(), first = e.querySelector('[role=combobox]')!.getBoundingClientRect()
    const range = document.createRange(); range.selectNodeContents(name)
    const text = range.getBoundingClientRect()
    return { clear: text.right <= first.left, oneLine: text.height < 24, left: Math.round(line.left), right: Math.round(line.right) }
  }))
  expect(rows.length).toBeGreaterThan(5)
  expect(rows.filter((r) => !r.clear || !r.oneLine)).toEqual([])
  expect(new Set(rows.map((r) => r.left)).size).toBe(1)
  expect(new Set(rows.map((r) => r.right)).size).toBe(1)
  await shot(page, 'coding-row-layout', info)
  await openSettingsPage(page, 'backends')
  const linked = page.locator('.settings-page > .sec', { has: page.locator('> .sec-title', { hasText: 'Linked servers' }) })
  await expect(linked).toHaveCount(1)
  await linked.scrollIntoViewIfNeeded()
  await shot(page, 'coding-linked-servers', info)
})

test('Coding and Models: every closed choice is read whole', async ({ page }, info) => {
  await devOn(page)
  for (const p of ['coding', 'coding/sessions', 'coding/git', 'coding/view', 'models'] as const) {
    await openSettingsPage(page, p)
    await page.waitForTimeout(800)
    expect(await cutChoices(page), p).toEqual([])
  }
  await shot(page, 'models', info)
})

test('Coding: git hosts say their state in a few words, under the switch that lets them use a token', async ({ page }, info) => {
  await devOn(page)
  await openSettingsPage(page, 'coding/git')
  const hosts = page.getByTestId('forge-status').locator('[data-testid^="forge-"]')
  await expect.poll(() => hosts.count(), { timeout: 20_000 }).toBeGreaterThan(3)
  await hosts.first().scrollIntoViewIfNeeded()
  for (const s of await hosts.evaluateAll((els) => els.map((e) => [...e.querySelectorAll('.hint')].at(-1)!.textContent!))) expect(s.length, s).toBeLessThan(24)
  const [sw, first] = [await row(page, 'sourcecontrol.tokens').boundingBox(), await hosts.first().boundingBox()]
  expect(sw!.y + sw!.height).toBeLessThanOrEqual(first!.y)
  const tall = await hosts.evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height > 36).length)
  expect(tall).toBe(0)
  await shot(page, 'coding-hosts', info)
  const told = hosts.locator('.hint[tabindex]').first() // the whole sentence is one hover away
  if (await told.count()) { await told.hover(); await expect(page.getByRole('tooltip')).toBeVisible() }
})

test('Delete now names the worktrees and asks; Cancel deletes nothing', async ({ page }, info) => {
  const calls: string[] = []
  const removed = [{ id: 'a', title: 'One', path: '/work/demo/one', rule: 'merged' }, { id: 'b', title: 'Two', path: '/work/demo/two', rule: 'idle' }]
  await stubApi(page, /\/cleanup\/run$/, ({ method }) => { calls.push(method); return { json: { at: Date.now(), dryRun: calls.length % 2 === 1, removed, kept: [], orphaned: [], failed: [], files: { captures: 0, logs: 0 }, bytes: 0 } } })
  await page.reload()
  await devOn(page)
  await openSettingsPage(page, 'coding/git')
  const button = page.getByTestId('wt-clean-now')
  await button.click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Delete 2 worktrees?')
  await expect(ask).toContainText('/work/demo/two')
  await shot(page, 'coding-delete-now', info)
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(ask).toHaveCount(0)
  expect(calls).toHaveLength(1) // the preview only
  await button.click()
  await ask.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.poll(() => calls.length).toBe(3)
})

test('on and off are switches: bypass sessions and the browser rows', async ({ page }) => {
  await devOn(page)
  await openSettingsPage(page, 'coding/sessions')
  const bypass = page.getByRole('switch', { name: 'Allow bypass-permissions coding sessions' })
  await expect(bypass).not.toBeChecked()
  await bypass.click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(bypass).not.toBeChecked() // turning it on still asks
  await openSettingsPage(page, 'browser')
  await page.locator('.settings-page [role=switch]').first().waitFor()
  await page.waitForTimeout(500)
  const pairs = await page.locator('.settings-page').evaluate((e) => [...e.querySelectorAll('select')].filter((s) => [...s.options].map((o) => o.value).sort().join() === 'off,on').length)
  expect(pairs).toBe(0)
})

test('Usage: the controls fit, models have names, and Limits has one Refresh', async ({ page }, info) => {
  await page.evaluate(() => { location.hash = '#mock' })
  try {
    await openSettingsPage(page, 'usage')
    await expect(page.locator('.u-row').first()).toBeVisible()
    const m = await page.evaluate(() => {
      const box = (e: Element) => e.getBoundingClientRect()
      const pg = box(document.querySelector('.settings-page')!)
      const text = (e: Element) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect() }
      return {
        out: [...document.querySelectorAll('.page-actions > *')].filter((e) => box(e).left < pg.left - 1 || box(e).right > pg.right + 1).length,
        blank: [...document.querySelectorAll('.u-aside, .u-row.model .u-name')].filter((e) => !e.textContent!.trim()).length,
        named: document.querySelectorAll('.u-row.model .u-name').length,
        spill: [...document.querySelectorAll('.u-row')].filter((e) => [...e.children].some((c) => box(c).right > box(e).right + 1)).length,
        titles: [...document.querySelectorAll('.settings-page .u-card > .sec-title')].map((e) => Math.round(text(e).left - box(e.parentElement!).left)),
      }
    })
    expect(m).toMatchObject({ out: 0, blank: 0, spill: 0 })
    expect(m.named).toBeGreaterThan(0)
    for (const x of m.titles) expect(x).toBeLessThanOrEqual(22) // the card's own padding, not twice
    await shot(page, 'usage', info)
    await page.getByRole('radio', { name: 'Limits', exact: true }).click()
    const refresh = page.locator('.settings-page').getByRole('button', { name: 'Refresh' })
    await expect(refresh).toHaveCount(1)
    const read = page.waitForRequest(/\/api\/usage\/limits\?refresh=1/)
    await refresh.click()
    await read // it reads the plans again, not the saved numbers
    await shot(page, 'usage-limits', info)
  } finally { await page.evaluate(() => { location.hash = '' }) }
})

test('Appearance: a new theme starts as the app looks, colour names are readable, sliders line up', async ({ page, theme }, info) => {
  await openSettingsPage(page, 'appearance')
  const sliders = await page.locator('.settings .g-opacity').evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent).map((e) => { const i = e.querySelector('input')!.getBoundingClientRect(), v = e.querySelector('span')!; return { w: Math.round(i.width), h: v.getBoundingClientRect().height, cut: v.scrollWidth > v.clientWidth } }))
  expect(sliders.length).toBeGreaterThan(0)
  expect(new Set(sliders.map((s) => s.w)).size).toBe(1)
  for (const s of sliders) { expect(s.w).toBeGreaterThan(120); expect(s.h).toBeLessThan(24); expect(s.cut).toBe(false) }
  await page.locator('.settings .g-opacity').first().scrollIntoViewIfNeeded()
  await shot(page, 'appearance-sliders', info)
  await page.getByRole('button', { name: 'Create theme' }).click()
  const want = theme === 'light' ? 'Light' : 'Dark'
  await expect(page.getByRole('radio', { name: want, exact: true }).last()).toBeChecked()
  await expect(page.getByRole('combobox', { name: 'Start from' })).toHaveValue(want)
  await page.getByRole('radio', { name: 'Advanced', exact: true }).click()
  const names = await page.locator('.te-row > span:first-child').evaluateAll((els) => els.map((e) => { const s = e.getBoundingClientRect(), c = e.nextElementSibling!.getBoundingClientRect(); return { w: s.width, clear: s.right <= c.left + 1, cut: e.scrollWidth > (e as HTMLElement).clientWidth + 1 } }))
  expect(names.length).toBeGreaterThan(10)
  expect(names.filter((n) => n.w < 80 || !n.clear || n.cut)).toEqual([])
  await shot(page, 'theme-editor', info)
  await page.getByRole('button', { name: 'Cancel' }).click()
})

test('Keybindings: keys make one column, the rest waits for the pointer, a clash is named and Escape keeps the key', async ({ page, env }, info) => {
  await put(env, { keybindings: [] })
  try {
    await openSettingsPage(page, 'shortcuts')
    const search = page.getByLabel('Search keybindings')
    const inset = await search.evaluate((e) => { const r = e.getBoundingClientRect(), c = e.closest('.sec')!.getBoundingClientRect(); return [r.left - c.left, c.right - r.right].map(Math.round) })
    for (const x of inset) { expect(x).toBeGreaterThanOrEqual(12); expect(x).toBeLessThanOrEqual(20) }
    const rows = await page.locator('.set-row:has(.kb-key)').evaluateAll((els) => els.map((e) => {
      const key = e.querySelector('.kb-key')!.getBoundingClientRect(), label = e.querySelector('.set-row-copy')!.getBoundingClientRect(), r = e.getBoundingClientRect()
      return { gap: Math.round(r.right - key.right), clear: label.right <= key.left + 1, h: r.height, shown: getComputedStyle(e.querySelector('.kb-more')!).opacity }
    }))
    expect(rows.length).toBeGreaterThan(40)
    expect(new Set(rows.map((r) => r.gap)).size).toBe(1)
    expect(rows.filter((r) => !r.clear || r.h > 60)).toEqual([])
    expect(rows.filter((r) => r.shown !== '0').length).toBeLessThanOrEqual(1) // the one the pointer rests on, if any
    const settings = page.locator('.set-row:has(.kb-key)', { has: page.getByRole('button', { name: /^Settings,/ }) })
    const before = await settings.boundingBox()
    await settings.hover()
    await expect(settings.locator('.kb-more')).toHaveCSS('opacity', '1')
    expect(await settings.boundingBox()).toEqual(before)
    const fit = await settings.locator('.kb-when').evaluate((e: HTMLInputElement) => ({ w: e.clientWidth, cut: e.scrollWidth > e.clientWidth }))
    expect(fit.w).toBeLessThan(160); expect(fit.cut).toBe(false)
    await shot(page, 'keybindings-hover', info)

    const key = settings.locator('.kb-key')
    const old = (await key.textContent())!
    await key.click()
    await expect(key).toContainText('Esc cancels')
    await page.keyboard.press('Escape')
    await expect(key).toHaveText(old)
    await key.click()
    await page.keyboard.press('Control+k')
    await expect(settings.locator('.set-row-desc')).toHaveText('Also used by Open anything.')
    await settings.hover()
    const [says, more] = [await settings.locator('.set-row-desc').evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().right }), await settings.locator('.kb-more').boundingBox()]
    expect(says).toBeLessThanOrEqual(more!.x) // the buttons do not cover it
    await shot(page, 'keybindings-clash', info)

    await search.fill('qwzx')
    await expect(page.getByText('No command matches')).toBeVisible()
    await shot(page, 'keybindings-none', info)
  } finally { await put(env, { keybindings: [] }) }
})

test('Notifications: the phone steps have air between a step and what it says', async ({ page }, info) => {
  await openSettingsPage(page, 'notifications')
  const steps = page.locator('.notify-setup .steps > li')
  await steps.first().scrollIntoViewIfNeeded()
  const m = await steps.evaluateAll((els) => els.map((li) => {
    const kids = [...li.children].map((c) => c.getBoundingClientRect())
    return { gaps: kids.slice(1).map((k, i) => Math.round(k.top - kids[i]!.bottom)), weight: getComputedStyle(li.querySelector('strong')!).fontWeight }
  }))
  expect(m.length).toBeGreaterThan(1)
  for (const s of m) { expect(s.weight).toBe('500'); for (const g of s.gaps) expect(g).toBeGreaterThanOrEqual(8) }
  await shot(page, 'general-phone-steps', info)
})
