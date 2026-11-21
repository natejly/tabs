import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'

const SHOTS = process.env.CANVAS_SHOTS
const TSX = `import { Section, Table } from 'boathouse/canvas'
export default function Canvas() {
  return <Section id="s1" title="Venue shortlist"><Table columns={['Venue', 'Capacity']} rows={[['Lakehouse', 40], ['Mill Hall', 60]]} /></Section>
}
`

test('canvas viewer: edge to edge, no inner header, zoom, presence chip, expanded', async ({ page, env, boot }, info) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['ct-create'] = { match: 'make the canvas tools page', tool: 'canvas_create', input: { title: 'Venue shortlist', tsx: TSX } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  const shot = async (name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}-${info.project.name.split('-').pop()}.png`) }) } }

  const agent = await call('POST', '/api/agents', { name: 'Kite' })
  await boot()
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill('Kite')
  await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea[placeholder^="Message Kite"]') // a Main chat is open after boot (#828): wait for Kite's own composer
  await box.fill('make the canvas tools page')
  await box.press('Enter')
  const card = page.locator('.transcript .canvas-card:has(iframe)').first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  await expect(card.locator('.canvas-card-head')).toBeVisible() // the inline card keeps its compact header
  await card.getByRole('button', { name: 'Open in panel' }).click()

  // Pane: the surface fills the viewer body, and the body holds no header of its own.
  const pane = page.locator('[aria-label="Kite canvas"]') // the viewer is a workbench tab pane now, not the Bot panel aside
  const body = pane.locator('.viewer-body')
  const frame = pane.locator('iframe.viewer-frame')
  await expect(frame).toBeVisible()
  await expect(body.locator('.viewer-head, .canvas-card-head')).toHaveCount(0)
  const [b, f] = [await body.boundingBox(), await frame.boundingBox()]
  expect(Math.abs(b!.width - f!.width)).toBeLessThan(2)
  expect(Math.abs(b!.height - f!.height)).toBeLessThan(2)
  await expect(pane.getByRole('toolbar', { name: 'Canvas tools' })).toBeVisible()

  // Zoom
  const pct = pane.locator('.canvas-zoom-pct')
  await expect(pct).toHaveText('100%')
  await pane.getByRole('button', { name: 'Zoom in' }).click()
  await expect(pct).toHaveText('125%')
  await expect(frame).toHaveCSS('transform', /matrix\(1\.25/)
  await pane.getByRole('button', { name: 'Zoom out' }).click()
  await pane.getByRole('button', { name: 'Zoom out' }).click()
  await expect(pct).toHaveText('75%')
  const z = await frame.boundingBox()
  expect(Math.abs(z!.width - b!.width)).toBeLessThan(2) // laid out wider, scaled down: still fills
  await shot('01-pane-zoom75')
  await pane.getByRole('button', { name: 'Fit' }).click()
  await expect(pct).toHaveText('100%')

  // Presence: only for the Bot's own edit (the update event says who wrote it). An owner write shows no chip; the Bot's canvas_edit does, for a few seconds.
  const cv = (await call('GET', `/api/canvases?agentId=${agent.id}`))[0]
  await call('POST', `/api/canvases/${cv.id}/rename`, { title: 'Venue shortlist 2' })
  await page.waitForTimeout(600)
  await expect(page.locator('.canvas-chip')).toHaveCount(0)
  const version = (await call('GET', `/api/canvases?agentId=${agent.id}`))[0].version
  const live = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  live['ct-edit'] = { match: 'edit the canvas now', tool: 'canvas_edit', input: { id: cv.id, baseVersion: version, ops: [{ op: 'set_title', title: 'Venue shortlist 3' }] } }
  writeFileSync(env.fakeScript, JSON.stringify(live, null, 2))
  await call('POST', '/api/sendPrompt', { agentId: agent.id, text: 'edit the canvas now', messageId: crypto.randomUUID() }) // the chat is not on screen while the viewer tab fills the window
  const chip = pane.locator('.canvas-chip')
  await expect(chip).toBeVisible()
  await expect(chip).toContainText('Kite is editing')
  await shot('02-pane-presence')
  await expect(chip).toHaveCount(0, { timeout: 8000 })

  // Versions opens the existing list; Done toggles back
  await pane.getByRole('button', { name: 'Versions' }).click()
  await expect(pane.locator('.viewer-history')).toBeVisible()
  await pane.getByRole('button', { name: 'Done', exact: true }).click() // the history bar's Done; the canvas menu has no History item
  await expect(frame).toBeVisible()

  // View source from the palette
  await pane.getByRole('button', { name: 'View source' }).click()
  await expect(pane.locator('.viewer-source')).toContainText('Venue shortlist')
  await expect(pane.locator('.canvas-zoom')).toHaveCount(0)
  await pane.getByRole('button', { name: 'View source' }).click()
  await expect(frame).toBeVisible()

  // Expanded: opened from the Library (double-click) it is the same surface beside the Bot's chat, no inner header
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('navigation', { name: 'Library' }).locator('.lib-row', { has: page.locator('span.truncate', { hasText: /^Kite$/ }) }).click()
  await page.getByRole('main', { name: 'Library' }).locator('.lib-card', { hasText: /Venue shortlist/ }).getByRole('button').first().dblclick()
  const full = page.getByRole('group', { name: /^Kite (canvas|tile)$/ })
  await expect(full.locator('iframe.viewer-frame')).toBeVisible()
  await expect(full.locator('.viewer-body').locator('.viewer-head, .canvas-card-head')).toHaveCount(0)
  await full.getByRole('button', { name: 'Zoom in' }).click()
  await expect(full.locator('.canvas-zoom-pct')).toHaveText('125%')
  await shot('03-expanded')
})
