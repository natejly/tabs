import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'
import { openSettingsPage, openUsage } from '../settingsNav'
import { PANE, openStagePanel } from '../stage'

const TSX = `import { Section, Table } from 'boathouse/canvas'
export default function Canvas() {
  return <Section id="s1" title="Venue shortlist"><Table columns={['Venue', 'Capacity']} rows={[['Lakehouse', 40], ['Mill Hall', 60]]} /></Section>
}
`
const open = async (page: import('@playwright/test').Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await page.locator(`.composer textarea[placeholder^="Message ${name}"]`).waitFor() // a Main chat (#828) is already open: wait for this Bot's own composer
}

test('Details pane shows an empty state instead of a blank body', async ({ page }) => {
  await open(page, 'Bot 07')
  await openStagePanel(page, 'Details')
  await expect(page.locator(PANE).getByText('Nothing running')).toBeVisible()
})

test('Usage: the chart data table is screen-reader only, not drawn or scrolling the page', async ({ page }) => {
  await openUsage(page)
  await expect(page.getByRole('heading', { name: 'Usage' }).first()).toBeVisible()
  const sr = page.locator('.sr-only table')
  await expect(sr).toHaveCount(1)
  const box = await page.locator('.sr-only:has(> table)').boundingBox()
  expect(box!.width).toBeLessThanOrEqual(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
})

test('canvas pane: zoom bar sits above the tool bar when the pane is narrow, no overlap', async ({ page, env }) => {
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['qa-canvas'] = { match: 'qa make canvas', tool: 'canvas_create', input: { title: 'Venue shortlist', tsx: TSX } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  await open(page, 'Bot 08')
  await shownChat(page).box.first().fill('qa make canvas')
  await shownChat(page).box.first().press('Enter')
  const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first()
  await expect(card).toBeVisible({ timeout: 40_000 })
  await card.getByRole('button', { name: 'Open in new tab' }).click()
  const pane = page.locator('[aria-label="Bot 08 canvas"]') // the viewer is a workbench tab pane now
  await expect(pane.getByRole('toolbar', { name: 'Canvas tools' })).toBeVisible()
  const t = (await pane.locator('.canvas-tools').boundingBox())!
  const z = (await pane.locator('.canvas-zoom').boundingBox())!
  expect(z.y + z.height <= t.y + 1 || t.x + t.width <= z.x + 1, 'tools and zoom must not overlap').toBe(true)
})
