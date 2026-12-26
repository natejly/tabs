import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { dismissAddress } from '../stage'
import { shotPath } from '../shot'

// Tabs in a group are half-width, flush, over a tinted band with the group's chip; ungrouped tabs are unchanged.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const tabs = (page: Page) => page.locator('.top-rail .bs-scroll .bs-tab')
let srv: Server, base = ''
test.beforeAll(async () => {
  srv = createServer((req, res) => { const n = decodeURIComponent((req.url ?? '/').slice(1)); res.setHeader('content-type', 'text/html'); res.end(`<title>${n}</title><body style="font:20px sans-serif">${n}`) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
})
test.afterAll(() => srv.close())
const page_ = (n: string) => `${base}/${encodeURIComponent(n)}`

async function newPage(page: Page, name: string): Promise<void> {
  const box = page.getByTestId('newtab').getByRole('combobox')
  for (let attempt = 0; attempt < 5 && !(await box.isVisible().catch(() => false)); attempt++) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press(`${MOD}+t`)
    await box.waitFor({ state: 'visible', timeout: 4000 }).catch(() => undefined)
  }
  await box.fill(page_(name)); await box.press('Enter')
  await expect(box).toBeHidden({ timeout: 10_000 })
  await expect(tabs(page).filter({ hasText: name }), `tab ${name}`).toHaveCount(1, { timeout: 30_000 }) // the title lands when the page loads: slow on a busy machine
  await dismissAddress(page) // only then: Escape on a loading page stops it
}

async function open(page: Page, names: string[]): Promise<void> {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+i`)
  await expect(page.getByTestId('newtab').getByRole('combobox')).toBeVisible({ timeout: 20_000 })
  for (const n of names) await newPage(page, n)
}

// Off the strip with no focus ring, motion done: the resting look.
async function rest(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.mouse.move(2, 700)
  await page.waitForTimeout(600)
}
// A real hand: pick the tab up, rest over the target while the neighbours slide aside, then let go in the opened slot.
async function dragHold(page: Page, from: Locator, to: Locator): Promise<void> {
  await from.click(); await rest(page)
  await expect(from).toBeVisible(); await expect(to).toBeVisible()
  const s = (await from.boundingBox())!, t = (await to.boundingBox())!, y = s.y + s.height / 2
  await page.mouse.move(s.x + 16, y); await page.mouse.down()
  await page.mouse.move(s.x + 4, y, { steps: 3 })
  await page.mouse.move(t.x + 8, y, { steps: 12 }); await page.waitForTimeout(400)
  await page.mouse.move(t.x + 9, y); await page.mouse.up()
  await rest(page)
}
const inGroup = (page: Page, name: string) => page.locator('.top-rail .bs-ug .bs-tab').filter({ hasText: name })
const named = (page: Page, name: string) => tabs(page).filter({ hasText: name }).first()

async function group(page: Page, members: string[], name: string): Promise<void> {
  await named(page, members[0]!).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add tab to new group' }).click()
  await page.getByLabel('Group name').fill(name)
  await page.keyboard.press('Escape')
  for (const m of members.slice(1)) {
    await named(page, m).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Add tab to group…' }).click()
    await page.getByRole('menuitem', { name }).click()
  }
}

test('grouped tabs: half width, flush, banded, distinct from loose tabs', async ({ page }, info) => {
  test.setTimeout(300_000)
  const A = ['Alpha one', 'Alpha two', 'Alpha three', 'Alpha four'], B = ['Beta one', 'Beta two', 'Beta three'], L = ['Loose one', 'Loose two', 'Loose three']
  await open(page, [...A, ...L, ...B])
  await group(page, A, 'Research')
  await group(page, B, 'Docs')
  await expect(page.getByTestId('tab-group')).toHaveCount(2)
  await named(page, 'Alpha two').click()
  await page.mouse.move(2, 700)
  await page.waitForTimeout(500)

  const w = async (loc: ReturnType<typeof named>) => (await loc.boundingBox())!
  const loose = await w(named(page, 'Loose one')), grouped = await w(named(page, 'Alpha three')), front = await w(named(page, 'Alpha two'))
  expect(grouped.width).toBeLessThanOrEqual(Math.max(32, loose.width * 0.6) + 0.5)
  expect(front.width).toBeGreaterThan(grouped.width)
  // flush: neighbours in a group touch
  const a3 = await w(named(page, 'Alpha three')), a4 = await w(named(page, 'Alpha four'))
  expect(Math.abs(a4.x - (a3.x + a3.width))).toBeLessThanOrEqual(1)
  // a gap separates the group from the loose tab beside it
  const l1 = await w(named(page, 'Loose one'))
  expect(l1.x - (a4.x + a4.width)).toBeGreaterThanOrEqual(10)
  // the group chip has a Tip, not a native title
  const chip = page.locator('.bs-gh').first()
  await expect(chip).not.toHaveAttribute('title', /.+/)
  await chip.hover()
  await expect(page.getByRole('tooltip').filter({ hasText: 'Research' })).toBeVisible()
  // a squished tab still names itself: aria-label and a tooltip card
  const sq = named(page, 'Alpha three').getByRole('tab')
  await expect(sq).toHaveAttribute('aria-label', /Alpha three/)
  await sq.hover()
  await expect(page.getByRole('tooltip').filter({ hasText: 'Alpha three' })).toBeVisible({ timeout: 5000 })
  // keyboard: Tab to a grouped tab and activate it
  await sq.focus(); await page.keyboard.press('Enter')
  await expect(named(page, 'Alpha three')).toHaveClass(/\bon\b/)
  await rest(page)
  const strip = page.locator('.top-rail .tr-stage')
  await strip.screenshot({ path: shotPath('grouped-tabs', `${info.project.name}-active.png`) })

  // crowded: more tabs
  for (let i = 0; i < 8; i++) await newPage(page, `Crowd ${i}`)
  for (let i = 0; i < 3; i++) { await named(page, `Crowd ${i}`).click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Add tab to group…' }).click(); await page.getByRole('menuitem', { name: 'Docs' }).click() }
  await named(page, 'Beta two').click()
  await rest(page)
  await strip.screenshot({ path: shotPath('grouped-tabs', `${info.project.name}-crowded.png`) })
  // crowded or not, no tab overlaps its neighbour
  const overlaps = () => tabs(page).evaluateAll((els) => { const r = els.map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0).sort((a, b) => a.left - b.left); return r.filter((b, i) => i > 0 && b.left < r[i - 1]!.right - 1).length })
  await expect.poll(overlaps).toBe(0)
  // collapse: only the group's front tab stays
  await chip.click()
  await expect.poll(async () => (await named(page, 'Alpha one').boundingBox())?.width ?? 0).toBeLessThan(1)
  await page.mouse.move(2, 700)
  await page.waitForTimeout(400)
  await strip.screenshot({ path: shotPath('grouped-tabs', `${info.project.name}-collapsed.png`) })
  await chip.click()
  // closing with the mouse holds the other widths, without overlap (a squished tab has no ×, as before: close the front one)
  await named(page, 'Alpha three').click()
  await page.waitForTimeout(500)
  const before = (await w(named(page, 'Alpha one'))).width
  await page.getByRole('button', { name: 'Close tab Alpha three' }).click()
  await page.waitForTimeout(400)
  expect(Math.abs((await w(named(page, 'Alpha one'))).width - before)).toBeLessThanOrEqual(1)
  await expect.poll(overlaps).toBe(0)
  await rest(page)
  // drag within loose tabs: the release lands in the opened slot, not at the end
  await dragHold(page, named(page, 'Loose three'), named(page, 'Loose two'))
  const x = async (n: string) => (await w(named(page, n))).x
  expect(await x('Loose three')).toBeLessThan(await x('Loose two'))
  await expect(inGroup(page, 'Loose three')).toHaveCount(0)
  // drag a loose tab onto a grouped one: it joins
  await dragHold(page, named(page, 'Loose one'), named(page, 'Alpha two'))
  await expect(inGroup(page, 'Loose one')).toHaveCount(1)
  // drag it back out onto a loose tab: it leaves
  await dragHold(page, named(page, 'Loose one'), named(page, 'Loose two'))
  await expect(inGroup(page, 'Loose one')).toHaveCount(0)
  // remove from group returns a loose, full-width tab
  await named(page, 'Beta one').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Remove from group' }).click()
  await page.waitForTimeout(400)
  await expect(inGroup(page, 'Beta one')).toHaveCount(0)
})

test('grouped tabs: in a roomy strip a grouped tab is about half a loose one', async ({ page }, info) => {
  test.setTimeout(200_000)
  await open(page, ['Alpha one', 'Alpha two', 'Loose one'])
  await group(page, ['Alpha one', 'Alpha two'], 'Research')
  await named(page, 'Loose one').click()
  await rest(page)
  await page.screenshot({ path: shotPath('grouped-tabs', `${info.project.name}-roomy-window.png`) })
  const w = async (n: string) => (await named(page, n).boundingBox())!.width
  expect((await w('Alpha one')) / (await w('Loose one'))).toBeLessThan(0.65)
  await page.locator('.top-rail .tr-stage').screenshot({ path: shotPath('grouped-tabs', `${info.project.name}-roomy.png`) })
  // a split pair inside a group stays one chip, and nothing overlaps
  await named(page, 'Alpha one').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split with current tab' }).click()
  await expect(page.locator('.bs-ug [data-testid="split-group"]')).toHaveCount(1)
  await rest(page)
  expect(await tabs(page).evaluateAll((els) => { const r = els.map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0).sort((a, b) => a.left - b.left); return r.filter((b, i) => i > 0 && b.left < r[i - 1]!.right - 1).length })).toBe(0)
  await page.locator('.top-rail .tr-stage').screenshot({ path: shotPath('grouped-tabs', `${info.project.name}-split.png`) })
})
