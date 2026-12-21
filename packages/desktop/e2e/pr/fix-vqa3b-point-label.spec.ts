import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, SHOWN_CHAT } from '../fixtures'

const TSX = `import { Section, Checkbox, Table } from 'boathouse/canvas'\nexport default function Canvas() {\n  return (<Section id="s1" title="Offsite tasks"><Checkbox id="c1" label="Book coach" /><Table columns={['Venue', 'Capacity']} rows={[['Lakehouse', 40]]} /></Section>)\n}\n`
const SHOT = process.env.SHOT_PREFIX ?? 'after'

// The point-mode label showed the raw tag ("th", "td") for anything the bridge had no noun for.
let before = ''
test.beforeEach(({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(({ env }) => { writeFileSync(env.fakeScript, before) })
// Its own Bot (21): a Bot's canvas pane is one tab per Bot, and Bot 02's still held the canvas other specs asked it for (no table), so the frame never showed a header.
test('point mode labels a table header by what it is, not their tag', async ({ page, env, boot }) => {
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['ct-create'] = { match: 'make the canvas tools page', tool: 'canvas_create', input: { title: 'Point label tasks', tsx: TSX } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  await boot()
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 21'); await page.getByRole('option', { name: /^Bot 21/ }).first().click() // by name: a chat hit that mentions Bot 21 can rank first
  const box = page.locator('.composer textarea[placeholder^="Message Bot 21"]') // a Main chat (#828) is open already: wait for this Bot's own composer
  const cards = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`)
  const had = await cards.count() // Bot 21 is shared: earlier specs asked it for their own canvas (no table) and their cards stay in its transcript
  await box.fill('make the canvas tools page'); await box.press('Enter')
  await expect(cards).toHaveCount(had + 1, { timeout: 30_000 })
  const card = cards.last()
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: 'Open in new tab' }).click()
  const pane = page.locator('[aria-label="Bot 21 canvas"]') // the viewer is a workbench tab pane now (the Bot panel hosts no viewers)
  const frame = pane.frameLocator('iframe.viewer-frame')
  await expect(frame.locator('th').first()).toBeVisible({ timeout: 60_000 }) // the canvas frame loads slowly on a busy machine
  await pane.getByRole('button', { name: /Point at part of the page/ }).click()
  await frame.locator('th', { hasText: 'Venue' }).click()
  const tag = pane.locator('.canvas-point-tag')
  await expect(tag).toHaveText('table header · Venue')
  await page.waitForTimeout(500)
  await page.screenshot({ path: `/Users/natejly/Desktop/personal-agent/qa-shots/vqa3-b/${SHOT}-point-label.png` })
})
