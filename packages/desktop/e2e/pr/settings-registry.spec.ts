import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { SETTINGS_REGISTRY, settingsEntry } from '@boathouse/protocol'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

/** Walks every Settings page with Dev mode off and on (each page's "More" group opened) and compares the visible `data-setting` ids with a committed snapshot. UPDATE_SNAPSHOT=1 rewrites it. */
const SNAP = join(import.meta.dirname, 'settings-registry.snapshot.json')
type Snap = Record<'off' | 'on', Record<string, string[]>>

const setDev = async (page: Page, on: boolean) => {
  await page.evaluate((v) => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(v), on)
  await page.reload()
  await page.locator('.rail').waitFor()
}
const ids = (page: Page) => page.locator('.settings-page [data-setting]').evaluateAll((els) => els.map((e) => e.getAttribute('data-setting')!))
/** Open the page's "More" group(s), so the rows folded under them are counted. */
async function openMore(page: Page) {
  const toggles = page.locator('.settings-page .more-toggle[aria-expanded=false]')
  for (let n = await toggles.count(), guard = 0; n > 0 && guard < 5; n = await toggles.count(), guard++) { await toggles.first().evaluate((el) => (el as HTMLElement).click()); await page.waitForTimeout(150) }
  await page.waitForTimeout(600)
}

async function walk(page: Page): Promise<Record<string, string[]>> {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const out: Record<string, string[]> = {}
  await page.locator('.set-nav [role=tab]').first().waitFor()
  const names = await page.locator('.set-nav [role=tab]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')!))
  for (const n of names) {
    await page.locator('.set-nav').getByRole('tab', { name: n, exact: true }).click()
    await page.waitForTimeout(1200) // pages load their rows from the server
    expect(await page.locator('.settings-page [data-more]').count(), `${n}: more than one "More" group`).toBeLessThanOrEqual(1) // each page has one collapsed group
    // a collapsed "More" toggle inside a card is that card's last row: nothing a plugin adds may render below it, where it would read as More's contents
    expect(await page.locator('.settings-page [data-more] > .more-toggle[aria-expanded=false]').evaluateAll((els) => els.filter((e) => e.parentElement!.nextElementSibling !== null && e.parentElement!.parentElement!.matches('section.sec') && !e.closest('h2')).length), `${n}: rows render below a collapsed More`).toBe(0)
    await openMore(page)
    const found = await ids(page)
    expect(new Set(found).size, `${n}: a registry id is rendered twice`).toBe(found.length)
    out[n] = [...found].sort()
  }
  // Connections: open every app once for the rows in its detail view (the card grid is the only way in)
  await page.locator('.set-nav').getByRole('tab', { name: 'Connections', exact: true }).click()
  await page.waitForTimeout(800)
  const cards = await page.locator('.settings-page button.app-card:not(.app-add)').count()
  const detail = new Set<string>()
  for (let i = 0; i < cards; i++) {
    await page.locator('.settings-page button.app-card:not(.app-add)').nth(i).click()
    await page.waitForTimeout(500)
    // A card either opens a detail page here (with a way back) or leaves for the app's own view or a dialog: only the first is walked.
    const back = page.getByRole('button', { name: 'Connections', exact: true }).first()
    if (await back.isVisible()) { for (const id of await ids(page)) detail.add(id); await back.click() }
    else {
      await page.keyboard.press('Escape')
      await openSettingsPage(page, 'Connections')
    }
    await page.waitForTimeout(300)
  }
  out['Connections (details)'] = [...detail].sort()
  return out
}

test('every visible settings row is in the registry, once per page, and matches the snapshot @quarantine', async ({ page }) => {
  test.setTimeout(300_000)
  const snap: Snap = { off: {}, on: {} }
  try {
    for (const mode of ['off', 'on'] as const) {
      await setDev(page, mode === 'on')
      snap[mode] = await walk(page)
    }
  } finally { await setDev(page, false).catch(() => {}) }

  const all = (m: Record<string, string[]>) => new Set(Object.values(m).flat())
  const off = all(snap.off), on = all(snap.on)
  // nothing unregistered
  for (const id of on) expect(settingsEntry(id), `unregistered data-setting "${id}"`).toBeTruthy()
  // Dev mode off shows no dev-tier row; Dev mode on shows everything off shows
  for (const id of off) expect(settingsEntry(id)!.tier, `${id} is dev tier but visible in plain mode`).not.toBe('dev')
  for (const id of off) expect(on.has(id), `${id} vanishes in Dev mode`).toBe(true)
  // every unconditional mac row renders in Dev mode; every unconditional everyday row renders without it
  for (const x of SETTINGS_REGISTRY.filter((y) => y.platforms.includes('mac') && !y.conditional)) {
    expect(on.has(x.id), `${x.id} never rendered with Dev mode on`).toBe(true)
    if (x.tier !== 'dev') expect(off.has(x.id), `${x.id} missing with Dev mode off`).toBe(true)
  }

  if (process.env.UPDATE_SNAPSHOT) writeFileSync(SNAP, JSON.stringify(snap, null, 2) + '\n')
  expect(snap).toEqual(JSON.parse(readFileSync(SNAP, 'utf8')) as Snap)
})
