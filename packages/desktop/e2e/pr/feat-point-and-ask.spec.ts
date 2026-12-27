import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'

const SHOTS = process.env.POINT_SHOTS ?? 'test-results/point-shots'
const tsx = (venue: string) => `import { Section, Checkbox, Table } from 'boathouse/canvas'
export default function Canvas() {
  return (<div><Section id="s1" title="Offsite tasks"><Checkbox id="c1" label="Book coach" /><Table columns={['${venue}', 'Capacity']} rows={[['Lakehouse', 40]]} /></Section><Section id="s2" title="Flights"><p>AA 12 leaves at nine in the morning from gate four.</p></Section></div>)
}
`
let script0 = ''
test.beforeEach(({ env }) => { script0 = readFileSync(env.fakeScript, 'utf8'); test.setTimeout(150_000) })
test.afterEach(({ env }) => { writeFileSync(env.fakeScript, script0) })

const api = (env: { url: string; token: string }) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
async function openBot(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.getByRole('option', { name: new RegExp(`^${name}`) }).first().click()
  const box = page.locator(`.composer textarea[placeholder^="Message ${name}"]`)
  await expect(box).toBeVisible()
  return box
}

test('several notes on a page go out as one message; the chat card can point; selected words can be asked about', async ({ page, env, boot }) => {
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['pa-create'] = { match: 'make the pointing page', tool: 'canvas_create', input: { title: 'Point page', tsx: tsx('Venue') } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  await boot()
  const sends: { text: string; viewing?: { points?: unknown[]; point?: unknown } }[] = []
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/sendPrompt$/.test(new URL(r.url()).pathname)) { const b = r.postDataJSON(); if (b?.viewing) sends.push(b) } })
  const box = await openBot(page, 'Bot 22')
  await box.fill('make the pointing page'); await box.press('Enter')
  const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).last()
  const frame = card.frameLocator('iframe')
  await expect(frame.locator('th').first()).toBeVisible({ timeout: 60_000 })
  const before = (await card.boundingBox())!

  await card.getByRole('button', { name: /Point at part of the page/ }).click()
  await frame.locator('th', { hasText: 'Venue' }).click()
  const pop = card.locator('.canvas-point-pop')
  await expect(pop).toBeVisible()
  await pop.getByRole('textbox').fill('Make this bigger')
  await page.waitForTimeout(400) // the popover has faded in
  await page.screenshot({ path: `${SHOTS}/popover.png` })
  await pop.getByRole('textbox').press('Enter')
  await expect(pop).toHaveCount(0)
  await expect(card.getByRole('button', { name: '1 note' })).toBeVisible()
  expect(sends, 'Enter adds a note, it does not send').toHaveLength(0)

  await frame.locator('p', { hasText: 'AA 12' }).click()
  await pop.getByRole('textbox').fill('Change the color')
  await pop.getByRole('textbox').press('Enter')
  await expect(frame.locator('[data-bh-pin]')).toHaveCount(2)
  expect((await frame.locator('[data-bh-pin]').first().boundingBox())!.width).toBeGreaterThanOrEqual(21)
  await card.getByRole('button', { name: '2 notes' }).click()
  const list = card.getByRole('list', { name: 'Notes to send' })
  const rows = await Promise.all([0, 1].map(async (i) => (await list.locator('li').nth(i).boundingBox())!))
  const what = (await list.locator('li').first().locator('.canvas-notes-item .ui-btn-label').boundingBox())!
  expect(what.y + what.height, 'a two-line note stays inside its own row').toBeLessThanOrEqual(rows[0]!.y + rows[0]!.height + 1)
  await list.locator('li').nth(1).hover()
  await expect(frame.locator('[data-bh-pin="2"][data-hi]')).toHaveCount(1)
  await page.screenshot({ path: `${SHOTS}/notes-list.png` })
  expect((await card.boundingBox())!.height, 'notes float: the card does not grow').toBeCloseTo(before.height, 0)

  // clicking a numbered pin opens its note again; saving it does not add a third
  await frame.locator('[data-bh-pin="1"]').click()
  await expect(pop.getByRole('textbox')).toHaveValue('Make this bigger')
  await pop.getByRole('textbox').press('Enter')
  await expect(card.getByRole('button', { name: '2 notes' })).toBeVisible()

  await card.locator('.canvas-notes-send').click()
  await expect.poll(() => sends.length).toBe(1)
  expect(sends[0]!.text.split('\n')).toEqual([expect.stringMatching(/^About the .*Venue.* on Point page: Make this bigger$/), expect.stringMatching(/^About .* on Point page: Change the color$/)])
  expect(sends[0]!.viewing!.points).toHaveLength(2)
  await expect(card.locator('.canvas-notes')).toHaveCount(0)
  await expect(frame.locator('[data-bh-pin]')).toHaveCount(0)

  // words selected in the page: one button quotes them into the composer
  await frame.locator('p', { hasText: 'AA 12' }).selectText()
  const ask = card.getByRole('button', { name: 'Ask Bot 22 about this' })
  await expect(ask).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/selection.png` })
  await ask.click()
  await expect(box).toHaveValue(/> AA 12 leaves at nine/)
})

test('notes survive a restart and a new version; a missing element is said so; the eleventh is refused', async ({ page, env, boot }) => {
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['pa-create2'] = { match: 'make the second pointing page', tool: 'canvas_create', input: { title: 'Second page', tsx: tsx('Venue') } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  await boot()
  const call = api(env)
  const box = await openBot(page, 'Bot 23')
  await box.fill('make the second pointing page'); await box.press('Enter')
  const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).last()
  await expect(card.frameLocator('iframe').locator('th').first()).toBeVisible({ timeout: 60_000 })
  // a card shrunk too small for the popover: Point opens the tab, already pointing
  const grip = card.getByRole('separator', { name: 'Resize canvas' })
  for (let i = 0; i < 6; i++) await grip.press('ArrowUp')
  expect((await card.locator('iframe').boundingBox())!.height).toBeLessThan(240)
  await card.getByRole('button', { name: /Point at part of the page/ }).click()
  const pane = page.locator('[aria-label="Bot 23 canvas"]')
  const frame = pane.frameLocator('iframe.viewer-frame')
  await expect(frame.locator('th').first()).toBeVisible({ timeout: 60_000 })
  await expect(pane.getByRole('button', { name: /Point at part of the page/ })).toHaveAttribute('aria-pressed', 'true')
  const pop = pane.locator('.canvas-point-pop')
  await page.waitForTimeout(800) // the tab is still sliding in: a click now can miss inside the frame
  await frame.locator('th', { hasText: 'Venue' }).click()
  await pop.getByRole('textbox').fill('Rename this column')
  await pop.getByRole('textbox').press('Enter')
  await frame.locator('p', { hasText: 'AA 12' }).click()
  await pop.getByRole('textbox').fill('Add the gate')
  await pop.getByRole('textbox').press('Enter')

  // a new version without the Venue header: its note stays, marked
  const bot = (await call('GET', '/api/agents') as { id: string; name: string }[]).find((a) => a.name === 'Bot 23')!
  const id = (await call('GET', `/api/canvases?agentId=${bot.id}`) as { id: string }[])[0]!.id
  await page.reload()
  await page.locator('.rail').waitFor()
  await call('POST', `/api/canvases/${id}/rename`, { title: 'Second page v2' })
  const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '[]') as { sel: string; name: string }[], `boathouse.canvasNotes.${id}`)
  expect(saved).toHaveLength(2)
  await page.evaluate(([k, v]) => localStorage.setItem(k!, v!), [`boathouse.canvasNotes.${id}`, JSON.stringify(saved.map((p, i) => (i === 0 ? { ...p, name: 'Gone column' } : p)))])
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBot(page, 'Bot 23').catch(() => {})
  await expect(pane.getByRole('button', { name: '2 notes' })).toBeVisible({ timeout: 30_000 })
  await expect(frame.locator('[data-bh-pin]')).toHaveCount(1)
  await pane.getByRole('button', { name: '2 notes' }).click()
  await expect(pane.getByRole('list', { name: 'Notes to send' }).locator('li').first()).toContainText('no longer there')
  await page.screenshot({ path: `${SHOTS}/missing.png` })

  // ten notes is the limit
  await page.evaluate(([k, v]) => localStorage.setItem(k!, v!), [`boathouse.canvasNotes.${id}`, JSON.stringify(Array.from({ length: 10 }, (_, i) => ({ ...saved[1]!, sel: `#none${i}` })))])
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBot(page, 'Bot 23').catch(() => {})
  await expect(pane.getByRole('button', { name: '10 notes' })).toBeVisible({ timeout: 30_000 })
  await pane.getByRole('button', { name: /Point at part of the page/ }).click()
  await frame.locator('th', { hasText: 'Capacity' }).click()
  await pop.getByRole('textbox').fill('one too many')
  await pop.getByRole('textbox').press('Enter')
  await expect(pop.getByRole('alert')).toContainText('10 notes is the most')
  await expect(pane.getByRole('button', { name: '11 notes' })).toHaveCount(0)
})

test('a widget made in chat is in the Library, opens from there, and can be deleted from its tile', async ({ page, env, boot }) => {
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['pa-widget'] = { match: 'make the tip calculator', tool: 'ui_render', input: { title: 'Tip calculator', spec: '$bill = 80\nroot = Stack([NumberInput("Bill", $bill, 1, 999), Stat("Tip", $bill * 0.2, "USD")])' } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  await boot()
  const call = api(env)
  const settings = await call('GET', '/api/settings')
  await call('PUT', '/api/settings', { ...settings, loop: { ...settings.loop, toolSearch: 'off' } })
  const box = await openBot(page, 'Bot 24')
  await box.fill('make the tip calculator'); await box.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .transcript .gu-card-chat .genui`).first()).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Library' }).first().click()
  const tile = page.locator('.lib-card', { hasText: 'Tip calculator' }).first()
  await expect(tile).toBeVisible()
  await expect(tile.locator('.lib-widget')).toContainText('Tip')
  await tile.hover()
  await page.screenshot({ path: `${SHOTS}/library-widget.png` })
  await tile.locator('.lib-card-main').click()
  await expect(page.getByRole('dialog', { name: 'Quick Look: Tip calculator' })).toContainText('Tip: 16')
  await page.screenshot({ path: `${SHOTS}/library-quicklook.png` })
  await page.keyboard.press('Escape')
  await tile.locator('.lib-card-main').dblclick()
  await expect(page.locator('.genui:visible').nth(0)).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/library-opened.png` })
  await page.locator('.top-rail').getByText('Library', { exact: true }).click()
  await tile.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const ask = page.getByRole('dialog', { name: 'Delete Tip calculator?' })
  await expect(ask).toContainText('removed for good')
  await ask.getByRole('button', { name: 'Delete' }).click()
  await expect(tile).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/library-deleted.png` })
})
