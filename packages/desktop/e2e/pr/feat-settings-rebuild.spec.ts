import type { Page } from '@playwright/test'
import { SETTINGS_WHERE } from '@boathouse/protocol'
import { expect, test } from '../fixtures'
import { PAGE_LABELS, openFolds, openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'
import { SETTINGS_GROUPS, type SettingsPage } from '../../src/renderer/src/lib/nav'

// The Settings rebuild (docs/audits/2026-12-27-settings.md). Playwright runs this in light and dark, at 900x600 and 1600x1000.
const mac = process.platform === 'darwin'
const S = '.settings-page'
const setDev = async (page: Page, on: boolean) => {
  await page.evaluate((v) => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(v), on)
  await page.reload()
  await page.locator('.rail').waitFor()
}
const listed = (dev: boolean) => SETTINGS_GROUPS.map((g) => ({ label: g.label, pages: g.pages.filter((p) => (dev || !p.startsWith('advanced/')) && (p !== 'snapshots' || mac)) })).filter((g) => g.pages.length)
const navigate = (env: { app: { evaluate: unknown } }, target: string) => (env.app as { evaluate(f: unknown, t: string): Promise<void> }).evaluate(({ BrowserWindow }: { BrowserWindow: { getAllWindows(): { webContents: { getURL(): string; send(c: string, t: string): void } }[] } }, t: string) => {
  BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.webContents.send('desktop:navigate', t)
}, target)
/** The page's name in the header: the nav is a select in a narrow window, the crumb is always there. */
const crumb = (page: Page) => page.locator('.set-crumb [aria-current=page]')
const api = async (env: { url: string; token: string }) => (await (await fetch(`${env.url}/api/settings`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as Record<string, unknown> & { plugins?: Record<string, Record<string, unknown>> }

test.afterEach(async ({ page }) => { await setDev(page, false).catch(() => {}) })

test('the page list has six groups, in order; Dev mode adds its three pages', async ({ page }) => {
  for (const dev of [false, true]) {
    await setDev(page, dev)
    await openSettingsPage(page, 'general')
    const nav = await page.locator('.set-nav .set-group-box').evaluateAll((gs) => gs.map((g) => ({ label: g.querySelector('.set-group')!.textContent, pages: [...g.querySelectorAll('[role=tab]')].map((x) => x.id.replace('set-tab-', '')) })))
    expect(nav).toEqual(listed(dev))
  }
})

test('every page opens, fits, and shows each of its rows once; the places named in messages are on their pages', async ({ page, theme, size, env }) => {
  test.setTimeout(150_000)
  await setDev(page, true)
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme)
  const home = new Map<string, string>(), wrong: string[] = []
  for (const id of listed(true).flatMap((g) => g.pages)) {
    await openSettingsPage(page, id)
    await expect(crumb(page)).toHaveText(PAGE_LABELS[id])
    await page.waitForTimeout(400) // rows load from the server
    await openFolds(page)
    for (const [key, [p, section]] of Object.entries(SETTINGS_WHERE) as [string, readonly [SettingsPage, string?]][]) {
      if (p === id && section && (key !== 'botComputers' || mac)) await expect(page.locator(S), `SETTINGS_WHERE.${key}: messages send people to "${section}" on ${p}`).toContainText(section) // Bot computers has a choice on a Mac only
    }
    const got = await page.locator(S).evaluate((root) => {
      const wide = [...root.querySelectorAll('.set-row, .field')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => (e.querySelector('.set-row-label, label')?.textContent ?? '').trim())
      return {
        rows: [...root.querySelectorAll('[data-setting]')].map((e) => e.getAttribute('data-setting')!),
        empty: [...root.querySelectorAll<HTMLElement>('section.sec:not([data-more])')].filter((s) => s.offsetParent !== null && !s.querySelector(':scope > :not(.sec-title):not(.sec-head)')).map((s) => s.querySelector('.sec-title')?.textContent ?? '?'),
        folds: root.querySelectorAll('[data-more]').length,
        wide, sideways: root.scrollWidth > root.clientWidth + 1,
      }
    })
    if (id !== 'archive') expect(got.rows.length, `${id} has no rows`).toBeGreaterThan(0)
    for (const r of new Set(got.rows)) { const at = home.get(r); if (at) wrong.push(`${r} is on ${at} and ${id}`); else home.set(r, id) }
    for (const r of got.rows.filter((x, i) => got.rows.indexOf(x) !== i)) wrong.push(`${r} is twice on ${id}`)
    for (const s of got.empty) wrong.push(`"${s}" on ${id} has a title and nothing under it`)
    for (const w of got.wide) wrong.push(`"${w}" on ${id} runs out of its row`)
    if (got.folds > 1) wrong.push(`${id} has ${got.folds} "More" folds`)
    if (got.sideways) wrong.push(`${id} scrolls sideways`)
    await page.screenshot({ path: shotPath('feat-settings-rebuild', `${id.replace('/', '-')}.${theme}.${size.width}.png`) })
  }
  expect(wrong).toEqual([])
  expect(home.size).toBeGreaterThan(200)
  expect(env.errors).toEqual([])
})

test('old links land on the row, on the page it moved to', async ({ page, env }) => {
  const moved: [link: string, now: SettingsPage][] = [
    ['settings:general#general.quiet-hours', 'notifications'],
    ['settings:coding#coding.diff-layout', 'coding/view'],
    ['settings:coding#coding.branch-prefix', 'coding/git'], // under More
    ['settings:coding#coding.snooze-presets', 'coding/sessions'],
    ['settings:advanced#about.database', 'data'],
    ['settings:safety#apps.view.backup', 'data'],
    ['settings:appearance#appearance.code-word-wrap', 'coding/view'],
  ]
  await openSettingsPage(page, 'about')
  for (const [link, now] of moved) {
    await navigate(env as never, link)
    await expect(crumb(page), link).toHaveText(PAGE_LABELS[now])
    await expect(page.locator(`${S} [data-setting="${link.split('#')[1]}"]`), link).toBeInViewport()
  }
  for (const [old, now] of [['settings:coding', 'coding'], ['settings:advanced', 'advanced'], ['settings:privacy', 'safety'], ['settings:tools', 'connections']] as const) {
    await navigate(env as never, old)
    await expect(crumb(page), old).toHaveText(PAGE_LABELS[now])
  }
})

test('search opens a moved row by its name and by an old name', async ({ page }) => {
  await openSettingsPage(page, 'general')
  for (const [q, name, now, row] of [
    ['quiet hours', /Quiet hours/, 'notifications', 'general.quiet-hours'],
    ['branch prefix', /Branch prefix/, 'coding/git', 'coding.branch-prefix'],
    ['terminal text size', /Terminal text size/, 'appearance', 'models.terminal-font-size'],
    ['automatic cleanup rules', /Clean up idle worktrees/, 'coding/git', 'coding.cleanup'], // its old name
  ] as const) {
    await page.getByRole('combobox', { name: 'Search settings' }).fill(q)
    await page.getByRole('option', { name }).first().click()
    await expect(crumb(page), q).toHaveText(PAGE_LABELS[now])
    const at = page.locator(`${S} [data-setting="${row}"]`)
    await expect(at, q).toBeInViewport()
    await expect(at, q).toBeFocused() // the landing takes focus: a search typed before it would lose its list
  }
})

test('a moved row still saves the setting it always did, and keeps it after a reload', async ({ page, env }) => {
  const was = await api(env)
  await openSettingsPage(page, 'coding/view')
  await page.locator(S).getByRole('switch', { name: 'Wrap long code lines' }).click()
  await expect.poll(async () => (await api(env)).codeWordWrap).toBe(!was.codeWordWrap)
  await page.locator(S).getByRole('switch', { name: 'Hide test files in diffs' }).click()
  await expect.poll(async () => (await api(env)).plugins?.['claude-code']?.diffHideTests).toBe(true)
  await openSettingsPage(page, 'general')
  await page.locator(S).getByRole('switch', { name: 'Let other apps start routines' }).click()
  await expect.poll(async () => (await api(env)).allowWebhooks).toBe(!was.allowWebhooks)
  await page.reload()
  await openSettingsPage(page, 'coding/view')
  await expect(page.locator(S).getByRole('switch', { name: 'Hide test files in diffs' })).toBeChecked()
  await page.locator(S).getByRole('switch', { name: 'Hide test files in diffs' }).click()
  await expect.poll(async () => (await api(env)).plugins?.['claude-code']?.diffHideTests).toBe(false)
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ codeWordWrap: was.codeWordWrap, allowWebhooks: was.allowWebhooks }) })
})

test('a setting has one home: other pages link to it', async ({ page }) => {
  await openSettingsPage(page, 'safety')
  await page.locator(S).getByRole('button', { name: 'Open Sessions' }).click()
  await expect(crumb(page)).toHaveText('Sessions')
  await expect(page.locator(`${S} [data-setting="coding.permission-act"]`)).toBeInViewport()
})

