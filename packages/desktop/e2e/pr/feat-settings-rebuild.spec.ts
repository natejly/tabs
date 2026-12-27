import type { Page } from '@playwright/test'
import { SETTINGS_WHERE } from '@boathouse/protocol'
import { expect, stubApi, test } from '../fixtures'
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
      if (p === id && section) await expect(page.locator(S), `SETTINGS_WHERE.${key}: messages send people to "${section}" on ${p}`).toContainText(section)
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
  await openSettingsPage(page, 'coding/git')
  await page.locator(S).getByRole('region', { name: 'Projects', exact: true }).getByRole('button', { name: 'Open Sessions' }).click()
  await expect(crumb(page)).toHaveText('Sessions')
  await expect(page.locator(`${S} [data-setting="coding.scope"]`)).toBeInViewport()
})

test('a link to a Dev mode page while Dev mode is off says so and offers the switch', async ({ page, env }) => {
  await navigate(env, 'settings:advanced/server')
  await expect(crumb(page)).toHaveText(PAGE_LABELS.general)
  const note = page.locator(`${S} .banner`, { hasText: 'only shown in Dev mode' })
  await expect(note).toContainText(`${PAGE_LABELS['advanced/server']} is only shown in Dev mode.`)
  await note.getByRole('button', { name: 'Turn on Dev mode' }).click()
  await expect(crumb(page)).toHaveText(PAGE_LABELS['advanced/server'])
  await expect(note).toHaveCount(0)
  await setDev(page, false)
  await navigate(env, 'settings:advanced/server')
  await note.getByRole('button', { name: 'Dismiss' }).click()
  await expect(note).toHaveCount(0)
})

test('Dev mode: the Library backup and Tabs Cloud pages under Built-in features link to their section instead of repeating it', async ({ page }) => {
  await setDev(page, true)
  for (const [name, row] of [['Library backup', 'apps.library-backup'], ['Tabs Cloud', 'apps.cloud']] as const) {
    await openSettingsPage(page, 'advanced/engines')
    await page.getByRole('region', { name: 'Built-in features', exact: true }).getByRole('button', { name: new RegExp(name) }).first().click()
    const app = page.locator('.app-detail')
    await expect(app).toContainText('Its settings are under Backup & storage.')
    await expect(app.getByRole('region', { name, exact: true }), `${name} is drawn once more`).toHaveCount(0)
    await app.getByRole('button', { name: 'Open Backup & storage' }).click()
    await expect(crumb(page)).toHaveText(PAGE_LABELS.data)
    await expect(page.locator(`${S} [data-setting="${row}"]`)).toHaveCount(1)
  }
})

test('names say what a row does: wrap switches together, two permission lists without a shared name, captures with recordings', async ({ page }) => {
  await openSettingsPage(page, 'coding/view')
  const rows = await page.locator(`${S} [data-setting]`).evaluateAll((els) => els.map((e) => e.getAttribute('data-setting')))
  const at = rows.indexOf('appearance.code-word-wrap')
  expect(rows.slice(at, at + 3)).toEqual(['appearance.code-word-wrap', 'coding.diff-wrap', 'coding.file-wrap'])
  await openSettingsPage(page, 'coding/sessions')
  const act = page.locator(`${S} [data-setting="coding.permission-act"] select`)
  await expect(act.locator('option')).toHaveText(['Ask', 'Allow edits', 'Allowed tools'])
  await expect(act).toHaveValue('auto') // the stored word stays
  await openSettingsPage(page, 'data')
  await expect(page.locator(`${S} [data-setting="general.browser-artifacts-days"]`)).toContainText('Keep page captures and recordings for')
})

test('a speech model that could not be downloaded says so on Voice, with "More" open for it', async ({ page, env, theme, size }) => {
  const FAILED = 'Downloading the model failed. Check the internet connection and try again.'
  const info = (await (await fetch(`${env.url}/api/transcription`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { local: Record<string, unknown> }
  await stubApi(page, /^\/api\/transcription$/, () => ({ json: { ...info, local: { ...info.local, binary: '/usr/bin/whisper-cli', ready: false, error: FAILED } } }))
  await page.reload() // the stub is in the page from its next load
  await page.locator('.rail').waitFor()
  await navigate(env as never, 'settings:voice') // not openSettingsPage: that opens every fold itself
  await expect(crumb(page)).toHaveText(PAGE_LABELS.voice)
  const told = page.locator(S).getByRole('region', { name: 'Speech models' }).getByRole('alert')
  await expect(told).toHaveText(FAILED)
  await told.scrollIntoViewIfNeeded()
  await page.screenshot({ path: shotPath('feat-settings-rebuild', `voice-model-failed.${theme}.${size.width}.png`) })
})

