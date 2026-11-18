import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'

// ⌘B steps the left rail: full -> icons -> hidden -> full. Hidden is zero width; the Show sidebar button brings it back; the state survives a reload.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/cmd-b-hide-rail'

test('⌘B cycles full, icons, hidden; Show sidebar restores; hidden survives reload; Stage fills the window', async ({ page, theme, size: vp }) => {
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-${n}.png` })
  const rail = page.locator('.rail')
  const width = async () => Math.round((await rail.boundingBox())!.width)
  const html = page.locator('html')
  const press = async () => { await page.locator('body').click({ position: { x: 5, y: 5 } }); await page.keyboard.press('ControlOrMeta+b') }
  await page.evaluate(() => { localStorage.removeItem('boathouse.railHidden'); localStorage.setItem('boathouse.railWidth', '240') })
  await page.reload()
  await expect.poll(width).toBe(240)
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  await shot('1-full')

  await press(); await expect.poll(width).toBeLessThan(150); expect(await width()).toBeGreaterThan(0)
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  await shot('2-icons')

  await press(); await expect.poll(width).toBe(0)
  await expect(html).toHaveAttribute('data-rail-hidden', /.*/)
  const rb = await page.locator('.chat-stage, .chat').first().boundingBox()
  expect(rb!.x).toBeLessThan(16) // content starts at the shell gutter, not after a rail
  await shot('3-hidden')

  // survives a reload; the button brings the rail back without the keyboard
  await page.reload()
  await expect.poll(width).toBe(0)
  const show = page.getByRole('button', { name: /^Show sidebar/ })
  await expect(show).toBeVisible()
  await show.click()
  await expect.poll(width).toBeGreaterThan(0)
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)

  // hidden -> full again via the third press
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '240'))
  await page.reload(); await expect.poll(width).toBe(240)
  await press(); await press(); await expect.poll(width).toBe(0)
  await press(); await expect.poll(width).toBe(240)
})
