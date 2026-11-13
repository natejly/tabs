import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, setMainSize, test } from '../fixtures'

const SHOTS = process.env.SHOTS_DIR ?? '/Users/natejly/Desktop/personal-agent/qa-shots/chat-header'
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const LONG = Array.from({ length: 40 }, (_, i) => `- [Link number ${i} about September in Bangkok](https://example.com/${i}) with some trailing words`).join('\n')

async function openBot(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(composer(page)).toBeVisible()
}

/** The header is one opaque bar; scrolled transcript content sits beneath it, never beside or between its items. */
async function check(page: Page, shot: string) {
  await composer(page).fill(LONG); await composer(page).press('Enter')
  await expect(page.locator('.assistant .md a').nth(5)).toBeVisible({ timeout: 20_000 })
  const bar = page.locator('.chat-bar')
  const sc = page.locator('.transcript')
  for (const top of [0, 300, 1200]) {
    await sc.evaluate((el, t) => { el.scrollTop = t }, top)
    const r = await page.evaluate(() => {
      const bar = document.querySelector('.chat-bar')!, b = bar.getBoundingClientRect(), cs = getComputedStyle(bar)
      const bg = cs.backgroundColor.match(/[\d.]+/g)!.map(Number)
      // topmost element at points along the bar must belong to the bar, not the transcript
      const hits = [] as string[]
      for (let x = b.left + 2; x < b.right; x += 24) for (const y of [b.top + 3, b.top + b.height / 2, b.bottom - 3]) {
        const e = document.elementFromPoint(x, y)
        if (e && !bar.contains(e) && document.querySelector('.transcript')!.contains(e)) hits.push(`${Math.round(x)},${Math.round(y)}`)
      }
      return { alpha: bg.length > 3 ? bg[3] : 1, width: b.width, panel: document.querySelector('.chat')!.getBoundingClientRect().width, hits }
    })
    expect(r.alpha, 'bar background is opaque').toBe(1)
    expect(Math.abs(r.width - r.panel), 'bar spans the panel').toBeLessThan(2)
    expect(r.hits, 'no transcript element is visible through the bar').toEqual([])
  }
  await sc.evaluate((el) => { el.scrollTop = 600 })
  mkdirSync(SHOTS, { recursive: true })
  await bar.screenshot({ path: join(SHOTS, `${shot}-bar.png`) })
  await page.screenshot({ path: join(SHOTS, `${shot}.png`) })
}

const tag = process.env.SHOT_TAG ?? 'after'
test('chat header bar wide', async ({ page }, ti) => { await openBot(page, 'Bot 10'); await check(page, `${tag}-${ti.project.name}-wide`) })
test('chat header bar narrow', async ({ page, env }, ti) => { await setMainSize(env.app, page, 760, 800); await openBot(page, 'Bot 10'); await check(page, `${tag}-${ti.project.name}-narrow`) })
