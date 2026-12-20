import { readFileSync, writeFileSync } from 'node:fs'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'

type Env = { url: string; token: string; app: ElectronApplication; fakeScript: string }

const LONGLINE = 'const veryLongIdentifier = ' + Array.from({ length: 40 }, (_, i) => `'segment_number_${i}'`).join(' + ') + ';'
const WIDE12 = `| ${Array.from({ length: 12 }, (_, i) => `Internationalization${i + 1}`).join(' | ')} |\n|${' --- |'.repeat(12)}\n| ${Array.from({ length: 12 }, (_, i) => `v${i + 1}`).join(' | ')} |`
const REPLIES: Record<string, string> = {
  widetable: `WIDETABLE intro.\n\n${WIDE12}`,
  narrowtable: 'NARROWTABLE intro.\n\n| a | b |\n|---|---|\n| 1 | 2 |',
  widecode: `WIDECODE intro.\n\n\`\`\`js\n${LONGLINE}\n\`\`\``,
  narrowcode: 'NARROWCODE intro.\n\n```js\nconst a = 1\n```',
}

async function ask(page: Page, key: string): Promise<Locator> {
  const box = shownChat(page).box
  await box.fill(`sef-${key}`)
  for (let i = 0; i < 20; i++) { await box.press('Enter'); await page.waitForTimeout(400); if ((await box.inputValue()) === '') break }
  const a = page.locator(`${SHOWN_CHAT} .assistant`).filter({ hasText: key.toUpperCase() }).last()
  await expect(a).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.md.streaming')).toHaveCount(0, { timeout: 15_000 })
  return a
}

const fades = (el: HTMLElement) => {
  const cs = getComputedStyle(el)
  const px = (n: string) => cs.getPropertyValue(n).trim()
  return { sw: el.scrollWidth, cw: el.clientWidth, l: px('--fade-l'), r: px('--fade-r'), mask: cs.maskImage || cs.webkitMaskImage }
}

test('overflowing tables and code blocks fade the side with more content; fitting ones do not', async ({ page, env }) => {
  const e = env as Env
  const raw = readFileSync(e.fakeScript, 'utf8')
  const s = JSON.parse(raw) as Record<string, unknown>
  for (const [k, reply] of Object.entries(REPLIES)) s[`sef-${k}`] = { match: `sef-${k}`, tool: 'none', input: {}, reply }
  writeFileSync(e.fakeScript, JSON.stringify(s))
  try {
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill('Bot 15')
    await page.keyboard.press('Enter')
    await expect(shownChat(page).box).toBeVisible()

    for (const [key, sel] of [['widetable', '.md-table'], ['widecode', '.codeblock pre']] as const) {
      const el = (await ask(page, key)).locator(sel)
      const start = await el.evaluate(fades)
      expect(start.sw, `${key} overflows`).toBeGreaterThan(start.cw)
      expect(start.mask).toContain('linear-gradient')
      expect(start.l, `${key} no left fade at scrollLeft 0`).toBe('0px')
      expect(start.r, `${key} right fade while more content`).toBe('16px')
      await el.evaluate((n) => { n.scrollLeft = 40 })
      await expect.poll(() => el.evaluate((n) => getComputedStyle(n).getPropertyValue('--fade-l').trim())).toBe('16px')
      await el.evaluate((n) => { n.scrollLeft = n.scrollWidth })
      await expect.poll(() => el.evaluate((n) => getComputedStyle(n).getPropertyValue('--fade-r').trim())).toBe('0px')
    }
    for (const [key, sel] of [['narrowtable', '.md-table'], ['narrowcode', '.codeblock pre']] as const) {
      const f = await (await ask(page, key)).locator(sel).evaluate(fades)
      expect(f.sw).toBeLessThanOrEqual(f.cw)
      expect([f.l, f.r], `${key} no fade when it fits`).toEqual(['0px', '0px'])
    }
  } finally { writeFileSync(e.fakeScript, raw) }
})
