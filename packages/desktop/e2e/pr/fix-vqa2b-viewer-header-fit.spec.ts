import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, SHOWN_CHAT } from '../fixtures'

const TSX = `import { Section, Checkbox } from 'boathouse/canvas'\nexport default function Canvas() {\n  return (<Section id="s1" title="Offsite tasks"><Checkbox id="c1" label="Book coach" /></Section>)\n}\n`

// A canvas's header (Updated status, refresh, pin, Share, Expand, Pop out, Close) overflowed the pane and clipped Pop out and Close.
test('canvas pane header keeps its More button inside the pane', async ({ page, env, boot }) => {
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['ct-create'] = { match: 'make the canvas tools page', tool: 'canvas_create', input: { title: 'Offsite tasks', tsx: TSX } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  await boot()
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 02'); await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea[placeholder^="Message Bot 02"]') // a Main chat (#828) is open already: wait for this Bot's own composer
  await box.fill('make the canvas tools page'); await box.press('Enter')
  const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  await card.getByRole('button', { name: 'Open in new tab' }).click()
  const pane = page.locator('[aria-label="Bot 02 canvas"]') // the viewer is a workbench tab pane now (the Bot panel hosts no viewers)
  await expect(pane.locator('iframe.viewer-frame')).toBeVisible()
  const p = (await pane.boundingBox())!
  for (const name of ['More']) { // a Stage tab's header has one More menu (Pop out lives in it); the tab owns Close
    const b = (await pane.getByRole('button', { name, exact: true }).boundingBox())!
    expect(b.x + b.width, `${name} right edge`).toBeLessThanOrEqual(p.x + p.width)
  }
  await page.screenshot({ path: '/Users/natejly/Desktop/personal-agent/qa-shots/vqa2-b/after-viewer-header.png' })
})
