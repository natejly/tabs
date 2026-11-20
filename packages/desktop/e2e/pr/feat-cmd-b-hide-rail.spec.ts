import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'

// ⌘B toggles the left rail: icons <-> hidden (the wide rail is a drag, not a ⌘B stop). Hidden is zero width; the Show sidebar button brings it back; the state survives a reload.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/cmd-b-hide-rail'

test('⌘B toggles icons and hidden; Show sidebar restores; the button sits on the traffic-light line; hidden survives reload; Stage fills the window', async ({ page, theme, size: vp }) => {
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-${n}.png` })
  const rail = page.locator('.rail')
  const width = async () => Math.round((await rail.boundingBox())!.width)
  const html = page.locator('html')
  const press = async () => { await page.locator('body').click({ position: { x: 5, y: 5 } }); await page.keyboard.press('ControlOrMeta+b') }
  await page.evaluate(() => { localStorage.removeItem('boathouse.railHidden'); localStorage.removeItem('boathouse.railWidth') })
  await page.reload()
  await expect.poll(width).toBeLessThan(150); expect(await width()).toBeGreaterThan(0)
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  await shot('1-icons')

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

  // hidden -> icons again (never the wide rail), and a rail dragged wide stays reachable: ⌘B hides it, the next press is icons
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '240'))
  await page.reload(); await expect.poll(width).toBe(240)
  await press(); await expect.poll(width).toBe(0)
  await press(); await expect.poll(width).toBeLessThan(150); expect(await width()).toBeGreaterThan(0)
  await press(); await expect.poll(width).toBe(0)

  // the Show sidebar button: on the window row's centreline (20: the lights are centred there too, main/frame.ts TOP_RAIL_CENTRE), 12px clear of the green light (ends at 68)
  test.skip(process.platform !== 'darwin', 'traffic lights')
  const b = (await show.boundingBox())!
  expect(Math.abs(b.y + b.height / 2 - 20)).toBeLessThanOrEqual(1)
  expect(b.x - 68).toBeGreaterThanOrEqual(12)
  const pill = (await page.locator('.top-rail .tr-chat .chat-id').boundingBox())!
  expect(pill.x).toBeGreaterThanOrEqual(b.x + b.width + 8) // the Bot pill is clear of the button
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-hidden-topleft.png`, clip: { x: 0, y: 0, width: 420, height: 60 } })
})
