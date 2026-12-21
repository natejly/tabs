import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, SHOWN_CHAT } from '../fixtures'

// Right-click a canvas tab -> Send to -> another Bot: the tab leaves this Bot's strip, the canvas now belongs to the other Bot, and its chat gets a note.
const TSX = `import { Section } from 'boathouse/canvas'
export default function Canvas() { return <Section id="s1" title="Send me" /> }
`
test('Send to moves a canvas tab to another Bot and tells it', async ({ page, env, boot }) => {
  test.setTimeout(120_000)
  const call = async (m: string, p: string, body?: unknown) => {
    const r = await fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${m} ${p}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['st-create'] = { match: 'make the send page', tool: 'canvas_create', input: { title: 'Send me', tsx: TSX } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  const kite = await call('POST', '/api/agents', { name: 'Kite' })
  const moss = await call('POST', '/api/agents', { name: 'Moss' })
  await boot()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Kite')
  await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea[placeholder^="Message Kite"]')
  await box.fill('make the send page')
  await box.press('Enter')
  const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  await card.getByRole('button', { name: 'Open in new tab' }).click()
  const tab = page.locator('.top-rail .bs-tab[data-kind="canvas"]')
  await expect(tab).toHaveCount(1)

  await tab.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Send to…' }).click()
  await page.getByRole('menuitem', { name: 'Moss' }).click()

  await expect(tab).toHaveCount(0) // gone from Kite's strip
  const cv = (await call('GET', `/api/canvases?agentId=${moss.id}`))[0]
  expect(cv.title).toBe('Send me')
  expect(await call('GET', `/api/canvases?agentId=${kite.id}`)).toHaveLength(0)
  await expect.poll(async () => JSON.stringify((await call('GET', `/api/agents/${moss.id}/transcript`)).entries)).toContain('sent you the canvas')
  await page.locator(`.rail .rail-bot[data-id="${moss.id}"]`).click()
  // The tab is Moss's now (the Stage is hidden on arrival, as for Move to, so read the saved state, not the strip).
  const owner = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.includes('boathouse.stage'))!; return (JSON.parse(localStorage.getItem(k)!).items as { kind: string; botId: string }[]).find((i) => i.kind === 'canvas')?.botId })
  expect(owner).toBe(moss.id)
})
