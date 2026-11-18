import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'
import { openStagePanel } from '../stage'

// Full screen: no chat strip; a composer floats at the bottom on the chat's side with the Bot's latest reply above it; ⌘J still opens the whole chat as a drawer.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/fullwidth-composer'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('full screen: a floating composer and reply card replace the chat strip; ⌘J keeps the drawer; the side mirrors', async ({ page, env, theme, size: vp }) => {
  test.skip(vp.width < 1000, 'a narrow window has no full-screen strip: the Stage already has the window')
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/1440-${n}-${theme}.png` })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  const id = await page.locator('.rail .rail-bot').nth(1).getAttribute('data-id')
  await fetch(`${env.url}/api/sendPrompt`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: id, messageId: crypto.randomUUID(), text: 'hello there' }) })
  await expect(page.getByText('hello there').first()).toBeVisible({ timeout: 30_000 })
  await openStagePanel(page, 'Details') // any item on the Stage will do
  const fc = page.locator('.fc')
  await expect(fc).toHaveCount(0) // split: the chat is beside the page, no floating composer
  await page.getByTestId('fullscreen').click()
  await expect(fc).toBeVisible()
  await expect(page.locator('.cs-chat.strip')).toHaveCount(1)
  expect((await page.locator('.cs-chat.strip').boundingBox())!.width).toBe(0) // no 48px strip any more
  const box = (await fc.boundingBox())!
  const cs = (await page.locator('.chat-stage').boundingBox())!
  expect(box.x - cs.x).toBeLessThan(40) // the chat's side (left)
  await expect(fc.locator('.fc-card')).toBeVisible({ timeout: 30_000 }) // the Bot's reply
  await shot('full')
  // typing sends to this Bot
  const area = fc.getByRole('textbox')
  await area.fill('second message from the floating composer'); await area.press('Enter')
  await expect(area).toHaveValue('')
  await page.keyboard.press(`${MOD}+j`) // the drawer: the whole chat, with what was sent
  await expect(page.locator('.cs-chat.strip.drawer')).toHaveCount(1)
  await expect(page.locator('.cs-chat-in').getByText('second message from the floating composer')).toBeVisible()
  await expect(fc).toHaveCount(0) // the drawer replaces it while open
  await shot('drawer')
  await page.keyboard.press(`${MOD}+j`)
  await expect(fc).toBeVisible()
  // Panel side left: the composer moves to the chat's side (right)
  const cur = await (await fetch(`${env.url}/api/settings`, { headers: auth })).json() as Record<string, unknown>
  try {
    await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: auth, body: JSON.stringify({ ...cur, stageSide: 'left' }) })
    await expect(page.locator('.chat-stage')).toHaveAttribute('data-side', 'left')
    const b2 = (await fc.boundingBox())!
    expect(cs.x + cs.width - (b2.x + b2.width)).toBeLessThan(40)
    await shot('full-left')
  } finally { await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: auth, body: JSON.stringify({ ...cur, stageSide: 'right' }) }) }
  // leaving full screen returns the chat beside the page
  await page.getByTestId('fullscreen').click()
  await expect(fc).toHaveCount(0)
})
