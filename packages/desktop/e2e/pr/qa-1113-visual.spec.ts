import http from 'node:http'
import { mkdirSync } from 'node:fs'
import { test, expect, setMainSize, SHOWN_CHAT } from '../fixtures'
import { gotoUrl } from '../stage'

// Visual review capture (QA 1113): rail + chat, Open box (⌘T), ⌘N box, Browser toolbar + autocomplete, at 1280 and 1600. Local fixture only.
const OUT = process.env.QA_SHOTS ?? '/Users/natejly/Desktop/personal-agent/qa-shots/qa-1113'
test('visual capture', async ({ page, env, theme, size }) => {
  test.skip(size.width < 1000, 'needs 1280/1600 windows')
  test.setTimeout(150_000)
  mkdirSync(OUT, { recursive: true })
  const srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Fixture page</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2716%27 height=%2716%27%3E%3Crect width=%2716%27 height=%2716%27 fill=%27%23e33%27/%3E%3C/svg%3E"><p>hello</p>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`
  try {
    for (const w of [1280, 1600]) {
      const tag = `${w}-${theme}`
      await setMainSize(env.app, page, w, 800)
      await page.locator('.rail').waitFor()
      await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 05'); await page.keyboard.press('Enter')
      const box = page.getByRole('textbox', { name: 'Message' })
      await expect(box).toBeVisible()
      await page.screenshot({ path: `${OUT}/chat-${tag}.png` })
      // At rest the composer is the two-line T3 card (#1076): textarea row + chip row = 82px. On the second pass a page is open, so the "@ this page" chip row sits above them inside the box (+32px, intended).
      const chipRow = await page.locator(`${SHOWN_CHAT} .composer > :not(.cshell-bar):not(textarea)`).count()
      const composerH = async () => Math.round((await page.locator(`${SHOWN_CHAT} .composer`).first().boundingBox())!.height)
      await expect.poll(composerH, { message: 'composer at rest is the two-line card (about 100px)', timeout: 5000 }).toBeGreaterThanOrEqual(96)
      await expect.poll(composerH, { timeout: 5000 }).toBeLessThanOrEqual(chipRow ? 140 : 112)
      await box.fill('a typed message that is long enough to see the composer at rest and typed')
      await page.screenshot({ path: `${OUT}/chat-typed-${tag}.png` })
      await box.fill('')
      await page.keyboard.press('ControlOrMeta+k')
      await page.screenshot({ path: `${OUT}/cmdn-empty-${tag}.png` })
      await page.locator('.palette input').fill('>')
      await page.screenshot({ path: `${OUT}/cmdn-commands-${tag}.png` })
      await page.keyboard.press('Escape')
            await page.keyboard.press('ControlOrMeta+t')
      await page.screenshot({ path: `${OUT}/openbox-${tag}.png` })
      await gotoUrl(page, url)
      await expect(page.locator('.bs-tab', { hasText: 'Fixture' }).first()).toBeVisible()
      await page.screenshot({ path: `${OUT}/browser-${tag}.png` })
      await page.getByTestId('omnibox').last().getByRole('textbox').fill('127')
      await page.waitForTimeout(500)
      await page.screenshot({ path: `${OUT}/autocomplete-${tag}.png` })
      await page.keyboard.press('Escape')
    }
  } finally { srv.close() }
})
