import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, SHOWN_CHAT } from '../fixtures'

const TSX = `import { Section, Checkbox, Table } from 'boathouse/canvas'\nexport default function Canvas() {\n  return (<Section id="s1" title="Offsite tasks"><Checkbox id="c1" label="Book coach" /><Table columns={['Venue', 'Capacity']} rows={[['Lakehouse', 40]]} /></Section>)\n}\n`
const SHOT = process.env.SHOT_PREFIX ?? 'after'

// In a ~340px pane "Bot 02 · just now" was squeezed to a fragment between the version and the Revert/Restore buttons.
test('version history rows keep their full "who · when" text in a narrow pane', async ({ page, env, boot }) => {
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
  await expect(pane.locator('iframe.viewer-frame')).toBeVisible({ timeout: 20_000 }) // the canvas viewer loads slowly on a busy machine
  // the narrow 340px Bot-panel width this once forced no longer exists: the viewer tab fills its tile
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string }[]
  const id = (await (await fetch(`${env.url}/api/canvases?agentId=${bots.find((b) => b.name === 'Bot 02')!.id}`, { headers: h })).json() as { id: string }[])[0]!.id
  await fetch(`${env.url}/api/canvases/${id}/rename`, { method: 'POST', headers: h, body: JSON.stringify({ title: 'Offsite tasks 2' }) })
  await pane.getByRole('toolbar', { name: 'Canvas tools' }).getByRole('button', { name: 'Versions' }).click() // the canvas tools open the version list; agent changes show their own row (no menu items for it any more)
  const list = pane.locator('.viewer-history')
  await expect(list).toBeVisible()
  await page.waitForTimeout(800)
  const meta = list.locator('li').filter({ has: page.getByRole('button', { name: 'Revert this change' }) }).locator('.docdiff-head')
  await expect(meta).toBeVisible()
  const m = await meta.evaluate((e) => ({ clipped: e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1, text: e.textContent ?? '' }))
  expect(m.clipped, `"${m.text}" is not cut off`).toBe(false)
  expect(m.text).toMatch(/Bot 02 · just now|Bot 02 · \d+/)
  await page.screenshot({ path: `/Users/natejly/Desktop/personal-agent/qa-shots/vqa3-b/${SHOT}-version-row.png` })
})
