import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'

const TSX = `import { Section, Checkbox, Table } from 'boathouse/canvas'\nexport default function Canvas() {\n  return (<Section id="s1" title="Offsite tasks"><Checkbox id="c1" label="Book coach" /><Table columns={['Venue', 'Capacity']} rows={[['Lakehouse', 40]]} /></Section>)\n}\n`

// In a ~340px pane the point popover ran edge to edge, and the version-history rows were wider than the pane.
test('point popover keeps a margin inside the pane; version history stays inside the pane', async ({ page, env, boot }) => {
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['ct-create'] = { match: 'make the canvas tools page', tool: 'canvas_create', input: { title: 'Offsite tasks', tsx: TSX } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  await boot()
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill('Bot 02'); await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea[placeholder^="Message Bot 02"]') // a Main chat (#828) is open already: wait for this Bot's own composer
  await box.fill('make the canvas tools page'); await box.press('Enter')
  const card = page.locator('.transcript .canvas-card:has(iframe)').first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  await card.getByRole('button', { name: 'Open in panel' }).click()
  const pane = page.locator('[aria-label="Bot 02 canvas"]') // the viewer is a workbench tab pane now (the Bot panel hosts no viewers)
  await expect(pane.locator('iframe.viewer-frame')).toBeVisible()
  // the narrow 340px Bot-panel width this once forced no longer exists: the viewer tab fills its tile
  await pane.getByRole('button', { name: /Point at part of the page/ }).click()
  const fr = (await pane.locator('iframe.viewer-frame').boundingBox())!
  await pane.locator('iframe.viewer-frame').click({ position: { x: 40, y: 60 } })
  const pop = pane.locator('.canvas-point-pop')
  await expect(pop).toBeVisible()
  await page.waitForTimeout(800)
  const p = (await pop.boundingBox())!
  expect(p.x - fr.x, 'left margin').toBeGreaterThanOrEqual(7)
  expect(fr.x + fr.width - (p.x + p.width), 'right margin').toBeGreaterThanOrEqual(7)
  await page.screenshot({ path: '/Users/natejly/Desktop/personal-agent/qa-shots/vqa2-b/after-point-popover.png' })

  // a second version (the Bot renames it), then the history panel
  await page.keyboard.press('Escape')
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string }[]
  const id = (await (await fetch(`${env.url}/api/canvases?agentId=${bots.find((b) => b.name === 'Bot 02')!.id}`, { headers: h })).json() as { id: string }[])[0]!.id
  await fetch(`${env.url}/api/canvases/${id}/rename`, { method: 'POST', headers: h, body: JSON.stringify({ title: 'Offsite tasks 2' }) })
  await pane.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: 'Version history' }).click() // history is in the More menu inside a tab
  await page.getByRole('menuitem', { name: /Review changes/ }).click()
  const list = pane.locator('.viewer-history')
  await expect(list).toBeVisible()
  await page.waitForTimeout(800) // the pane and the panel animate in: measure at rest
  const pb = (await pane.boundingBox())!
  for (const row of await list.locator('li').all()) {
    const b = (await row.boundingBox())!
    expect(b.x, 'row left').toBeGreaterThanOrEqual(pb.x - 1)
    expect(b.x + b.width, 'row right').toBeLessThanOrEqual(pb.x + pb.width + 1)
  }
  for (const btn of await list.getByRole('button').all()) {
    const b = (await btn.boundingBox())!
    expect(b.x + b.width, 'button right edge inside the pane').toBeLessThanOrEqual(pb.x + pb.width)
  }
  await page.screenshot({ path: '/Users/natejly/Desktop/personal-agent/qa-shots/vqa2-b/after-version-history.png' })
})
