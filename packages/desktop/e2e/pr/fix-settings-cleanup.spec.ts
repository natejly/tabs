import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openFolds, openSettingsPage } from '../settingsNav'

/** The cleaned-up Settings: the Browser page, Phone alerts and quiet hours on Notifications, no Mac words elsewhere, and every control saves. */
const PAGES = ['General', 'Notifications', 'Appearance', 'Chat', 'Browser', 'Keybindings', 'Voice', 'Models', 'Safety', 'Coding agents', 'Sessions', 'Projects & Git', 'Diffs & terminal', 'Connections', 'Backup & storage', 'Advanced']
const get = async <T,>(env: { url: string; token: string }, path: string) => (await (await fetch(`${env.url}${path}`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as T
const reopen = async (page: Page, name: string) => {
  await page.reload()
  await page.locator('.rail').waitFor()
  await openSettingsPage(page, name)
  await page.waitForTimeout(1200) // plugin rows load after the page
}

test('Phone alerts and quiet hours are on Notifications, and quiet hours save to the server', async ({ page, env }) => {
  await openSettingsPage(page, 'Notifications')
  await expect(page.locator('[data-setting="general.notifications"]')).toContainText('Send alerts')
  const row = page.locator('[data-setting="general.quiet-hours"]')
  await row.getByRole('switch').click()
  await page.getByLabel('Quiet from').fill('21:30')
  await page.getByRole('button', { name: 'Saturday' }).click()
  await expect.poll(() => get(env, '/api/apps/notify/quiet')).toEqual({ on: true, start: '21:30', end: '07:00', days: [0, 1, 2, 3, 4, 5] })
  await reopen(page, 'Notifications')
  await expect(row.getByRole('switch')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByLabel('Quiet from')).toHaveValue('21:30')
  await expect(page.getByRole('button', { name: 'Saturday' })).toHaveAttribute('aria-pressed', 'false')
})

test('search lands on a folded row and on the Browser page', async ({ page }) => {
  await openSettingsPage(page, 'General')
  for (const [q, id, tab] of [['home button', 'general.show-home-button', 'Browser'], ['power profile', 'general.power-profile', 'General'], ['quiet hours', 'general.quiet-hours', 'Notifications']] as const) {
    await page.getByRole('combobox', { name: 'Search settings' }).fill(q)
    await page.locator('.set-search-list').getByRole('option').first().click()
    await expect(page.locator('.set-nav').getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator(`.settings-page [data-setting="${id}"]`).first()).toBeVisible()
  }
})

test('no page says Mac or shows a Mac key on another computer', async ({ page }) => {
  test.skip(process.platform === 'darwin', 'Mac words are right on a Mac')
  test.setTimeout(120_000)
  for (const name of PAGES) {
    await openSettingsPage(page, name)
    await page.waitForTimeout(1200)
    await openFolds(page)
    const text = (await page.locator('.settings-page').innerText()).replace(/^.*\(Mac app\)$/gm, '') // an engine that only the Mac app has says so
    expect(text.match(/(this|your|the) Mac\b(?! mini| app)|⌘|⌥|macOS/gi) ?? [], name).toEqual([])
  }
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'SnapShots' })).toHaveCount(0)
})

// Every switch and one-of choice on a page: change it, reload, check it stayed, then put it back.
// Not saved on change by design: Dev mode changes the pages themselves, quiet hours has its own test above, the two filters only narrow a list,
// the backup card saves with its Save button, a model server that is not installed is refused with a message, the account
// pickers and the ACP agent list choose what to add next, one snooze or row-layout menu adds or removes others (so "the third menu" is another one after a reload), "Always allow" asks first, and the autonomy level turns Custom once an area below is changed.
// 'autonomy.service' would install a real background service in the account that runs the tests; a test server refuses it.
const SKIP = new Set(['general.dev-mode', 'autonomy.service', 'general.quiet-hours', 'appearance.community-themes', 'voice.models', 'apps.view.backup', 'apps.library-backup', 'models.local-backend', 'models.acp-agents', 'coding.snooze-presets', 'coding.row-layout', 'issues.accounts', 'health.local-exec', 'autonomy.level'])
type Ctl = { id: string; kind: 'switch' | 'radio' | 'select'; n: number }
const loc = (page: Page, c: Ctl): Locator => {
  const row = page.locator(`.settings-page [data-setting="${c.id}"]`).first()
  if (c.kind === 'switch') return row.getByRole('switch').nth(c.n)
  if (c.kind === 'radio') return row.getByRole('radio').nth(c.n)
  return row.locator('select, button[role=combobox]').nth(c.n)
}
const read = async (l: Locator, kind: Ctl['kind']) => (kind === 'select' ? l.evaluate((e) => (e instanceof HTMLSelectElement ? e.value : (e.textContent ?? '').trim())) : (await l.getAttribute('aria-checked')) ?? String(await l.isChecked()))

for (const name of PAGES.filter((n) => n !== 'Advanced')) { // the one free choice there (document search) asks first
  test(`${name}: every switch and choice is still set after a reload`, async ({ page, env }) => {
    test.setTimeout(240_000)
    const coding = await get<object>(env, '/api/claude-code/config') // put back below: later specs in this worker read the defaults
    await page.route('**/openvsx/**', (r) => r.fulfill({ json: { items: [], total: 0 } })) // no network here
    const refused: string[] = []
    page.on('response', (r) => { if (r.status() >= 400) refused.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname} ${r.request().postData() ?? ''}`) })
    await openSettingsPage(page, name)
    await page.waitForTimeout(1200)
    await openFolds(page)
    const found = await page.locator('.settings-page [data-setting]').evaluateAll((rows) => rows.flatMap((r) => {
      const id = r.getAttribute('data-setting')!
      const own = (sel: string) => [...r.querySelectorAll(sel)].filter((e) => e.closest('[data-setting]') === r && !(e as HTMLButtonElement).disabled && e.getAttribute('aria-disabled') !== 'true')
      const out: { id: string; kind: 'switch' | 'radio' | 'select'; n: number }[] = []
      r.querySelectorAll('[role=switch]').forEach((e, n) => { if (own('[role=switch]').includes(e)) out.push({ id, kind: 'switch', n }) })
      const radios = [...r.querySelectorAll('[role=radio]')]
      const off = radios.findIndex((e) => e.getAttribute('aria-checked') === 'false' && own('[role=radio]').includes(e))
      if (off >= 0) out.push({ id, kind: 'radio', n: off })
      r.querySelectorAll('select, button[role=combobox]').forEach((e, n) => { if (own('select, button[role=combobox]').includes(e)) out.push({ id, kind: 'select', n }) })
      return out
    }))
    const changed: (Ctl & { was: string; now: string })[] = []
    for (const c of found.filter((c) => !SKIP.has(c.id))) {
      const l = loc(page, c)
      if (!(await l.isVisible().catch(() => false)) || !(await l.isEnabled())) continue // one switch can lock another
      const was = await read(l, c.kind)
      if (c.kind !== 'select') await l.click()
      else if (await l.evaluate((e) => e instanceof HTMLSelectElement)) {
        const next = await l.evaluate((e) => [...(e as HTMLSelectElement).options].find((o) => !o.disabled && o.value !== (e as HTMLSelectElement).value)?.value)
        if (next === undefined) continue
        await l.selectOption(next)
      } else {
        await l.click()
        const opt = page.locator('[role=listbox] [role=option][aria-selected=false]:not([aria-disabled=true])').first()
        if (!(await opt.count())) { await page.keyboard.press('Escape'); continue }
        await opt.click()
      }
      const confirm = page.getByRole('alertdialog')
      if (await confirm.count()) { await page.keyboard.press('Escape'); continue } // a risky change asks first; left alone
      await page.waitForTimeout(250)
      const now = await read(l, c.kind).catch(() => was)
      if (now !== was) changed.push({ ...c, was, now })
    }
    expect(found.length === 0 || changed.length > 0, `${name}: nothing on the page took a change`).toBe(true)
    await page.waitForTimeout(1000)
    await reopen(page, name)
    await openFolds(page)
    const lost: string[] = []
    for (const c of changed) {
      const l = loc(page, c)
      if (!(await l.count())) continue // the row is only there while another one is set a certain way
      // Saved values arrive a moment after the page draws, later still on a busy computer.
      let after = await read(l, c.kind)
      for (let i = 0; after !== c.now && i < 50; i++) { await page.waitForTimeout(100); after = await read(l, c.kind).catch(() => after) }
      if (after !== c.now) lost.push(`${c.id} (${c.kind}): set ${c.now}, reads ${after} after reload`)
    }
    console.log(`${name}: ${changed.length} of ${found.length} controls changed and re-read`)
    const back = await fetch(`${env.url}/api/claude-code/config`, { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify(coding) })
    expect(back.status, 'coding settings put back').toBe(200)
    expect({ lost, refused }).toEqual({ lost: [], refused: [] })
  })
}
