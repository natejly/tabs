import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Chat only with tabs open: the top rail shows the Bot's name and no "N tabs" chip beside it.
const SHOTS = join(tmpdir(), 'no-tab-count')

test('Chat only header shows the Bot name and no tab count', async ({ page, env, theme, size: vp }) => {
  mkdirSync(SHOTS, { recursive: true })
  const auth = { authorization: `Bearer ${env.token}` }
  const agents = (await (await fetch(`${env.url}/api/agents`, { headers: auth })).json()) as { id: string; name: string }[]
  const A = agents.find((a) => a.name === 'Bot 01')!
  await page.evaluate((a) => {
    const web = (n: string) => ({ kind: 'web', ref: `own${n}`, botId: a, title: `Mine ${n}` })
    localStorage.setItem('boathouse.stage', JSON.stringify({ v: 3, items: [web('1'), web('2'), { kind: 'pane', ref: 'Details', botId: a, title: 'Details' }] }))
    localStorage.setItem('boathouse.web.urls', JSON.stringify({ own1: 'http://127.0.0.1:9/one', own2: 'http://127.0.0.1:9/two' }))
  }, A.id)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail .rail-bot[data-id="${A.id}"]`).click()
  const cs = page.locator('.chat-stage')
  if ((await cs.getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await expect(page.locator('.top-rail .bs-tab')).not.toHaveCount(0) // the Bot has tabs open
  await page.keyboard.press('ControlOrMeta+u') // Chat only
  await expect(cs).toHaveAttribute('data-stage', 'off')
  const rail = page.locator('.top-rail')
  await expect(rail).toContainText('Bot 01')
  await expect(rail).not.toContainText(/\d+\s+tabs?\b/i)
  await expect(page.getByTestId('pages-chip')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-chat-only-${theme}.png`, clip: { x: 0, y: 0, width: vp.width, height: 90 } })
})
