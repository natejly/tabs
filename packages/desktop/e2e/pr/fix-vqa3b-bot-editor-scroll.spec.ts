import { test, expect } from '../fixtures'

const SHOT = process.env.SHOT_PREFIX ?? 'after'
// In a short window the Bot editor body scrolls, but nothing said so and More sat below the fold.
test('Bot editor: a bottom fade shows there is more, and More is reachable by scrolling', async ({ page, env }) => {
  await env.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(1300, 640) })
  await page.waitForTimeout(400)
  await page.locator('.rail-bot').nth(1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
  const body = page.locator('.ui-dialog:has(#bot-editor) .ui-dialog-body')
  await expect(body).toBeVisible()
  await page.waitForTimeout(700)
  const fade = () => body.evaluate((e) => parseFloat(getComputedStyle(e, '::after').opacity))
  expect(await body.evaluate((e) => e.scrollHeight > e.clientHeight), 'the body scrolls in a short window').toBe(true)
  expect(await fade(), 'fade shows while more is below').toBeGreaterThan(0.9)
  await page.screenshot({ path: `/Users/natejly/Desktop/personal-agent/qa-shots/vqa3-b/${SHOT}-bot-editor-640.png` })
  await body.evaluate((e) => { e.scrollTop = e.scrollHeight })
  await page.waitForTimeout(300)
  expect(await fade(), 'fade is gone at the end').toBeLessThan(0.05)
  const more = body.locator('.ed-more > summary')
  await expect(more).toBeVisible()
  const [m, b] = [(await more.boundingBox())!, (await body.boundingBox())!]
  expect(m.y + m.height, 'More is inside the visible body').toBeLessThanOrEqual(b.y + b.height)
  await page.screenshot({ path: `/Users/natejly/Desktop/personal-agent/qa-shots/vqa3-b/${SHOT}-bot-editor-640-end.png` })
})
