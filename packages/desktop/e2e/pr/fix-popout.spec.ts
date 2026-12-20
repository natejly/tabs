import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'

// Regression: "Pop out" did nothing. It must open a second window that renders the item.
test('Pop out opens a window rendering the file', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 01'); await page.keyboard.press('Enter')
  await expect(shownChat(page).box).toBeVisible()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: 'notes.md', exact: true }).first().click()
  const full = page.getByRole('group', { name: /^Bot 01 (file|tile)$/ }).and(page.locator('.stage-item:not(.kept)')).filter({ has: page.locator('.viewer-head') }).last() // the file opens as a workbench tab pane (the Bot panel is gone)
  await page.getByRole('button', { name: 'Open in new tab' }).click()
  await full.waitFor()
  const opened = env.app.waitForEvent('window', { timeout: 10_000 })
  await full.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: /^Pop out/ }).click() // a tab's viewer keeps Pop out in its More menu
  const pop = await opened
  expect(pop.url()).toContain('#/pop/')
  await pop.locator('.popout').waitFor()
  await expect(pop.locator('.viewer-head').getByRole('textbox', { name: 'File name' })).toHaveValue('notes.md')
  await pop.close()
})

test('Pop out on the chat canvas card and the pane header opens a window rendering the canvas', async ({ page, env, boot }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['po-create'] = { match: 'make the popout canvas', tool: 'canvas_create', input: { title: 'Popout canvas', tsx: "import { Section } from 'boathouse/canvas'\nexport default function C() { return <Section id=\"s1\" title=\"Hello pop\" /> }\n" } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  await call('POST', '/api/agents', { name: 'Kite' })
  await boot()
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Kite'); await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea[placeholder^="Message Kite"]') // a Main chat (#828) is already open: wait for Kite's own composer
  await box.fill('make the popout canvas'); await box.press('Enter')
  const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  const opened = env.app.waitForEvent('window', { timeout: 10_000 })
  await card.getByRole('button', { name: 'Pop out', exact: true }).click()
  const pop = await opened
  expect(pop.url()).toContain('#/pop/canvas/')
  await pop.locator('.popout').waitFor()
  await expect(pop.frameLocator('iframe').getByText('Hello pop')).toBeVisible({ timeout: 15_000 })
  await pop.close()
})
