import { setLayout } from '../stage'
import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'

// The blank New tab chip is a plain page chip (no plus: it read as a second + button), the strip's + sits on the chips' midline, and + on a blank New tab focuses it instead of stacking another.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/newtab-chip-plus'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('New tab chip has no plus, + is centred on the chips, + on a blank New tab adds nothing', async ({ page, theme, size: vp }) => {
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  const rail = page.locator('.top-rail')
  const plus = rail.locator('.stage-open')
  const chips = rail.locator('.bs-tab')
  const mid = (l: typeof chips) => l.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return r.y + r.height / 2 }))
  const aligned = async (label: string) => {
    const pb = (await plus.boundingBox())!, rb = (await rail.boundingBox())!, full = (await rail.locator('.tr-layout').first().boundingBox())!
    const pc = pb.y + pb.height / 2
    expect(Math.abs(pc - (rb.y + rb.height / 2)), `${label}: + centre ${pc} vs rail centre`).toBeLessThanOrEqual(1)
    expect(Math.abs(pc - (full.y + full.height / 2)), `${label}: + vs layout icon`).toBeLessThanOrEqual(1)
  }
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-${n}.png`, clip: { x: 0, y: 0, width: vp.width, height: 90 } })

  await plus.click()
  const nt = rail.locator('.bs-tab[data-kind="newtab"]')
  await expect(nt).toHaveCount(1)
  await expect(nt.locator('.bs-ico svg')).toBeVisible()
  expect(await nt.locator('.bs-ico').innerHTML()).not.toMatch(/M12 5v14|M5 12h14|<path d="M12 5/) // not a plus glyph
  await aligned('one new tab'); await shot('one')
  await plus.click(); await page.keyboard.press(`${MOD}+t`)
  await expect(chips).toHaveCount(1) // + / ⌘T on a blank New tab focuses it
  await expect(page.getByTestId('newtab').getByRole('combobox')).toBeFocused()

  for (let n = 0; n < 6; n++) { await plus.click(); await expect(nt).toHaveCount(1); const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill(`http://127.0.0.1:1/p${n}`); await f.press('Enter'); await expect(nt).toHaveCount(0) }
  await plus.click()
  await expect(chips).toHaveCount(7)
  await page.mouse.move(vp.width / 2, vp.height - 100); await page.waitForTimeout(300)
  await aligned('seven tabs'); await shot('seven')

  // One layout control, in split and in Full alike (it replaced the separate ⤢ and layout buttons).
  const lay = rail.locator('.tr-layout')
  const narrow = vp.width < 1000 // no split here: the Stage has the window
  if (!narrow) { await setLayout(page, 'split'); await expect(rail).toHaveAttribute('data-layout', 'split'); await setLayout(page, 'full') }
  await expect(lay).toHaveCount(narrow ? 1 : 2) // the other layouts: Chat only and Split; a narrow window has no Split
  await expect(rail.locator('.tr-full')).toHaveCount(0)
  await page.mouse.move(vp.width / 2, vp.height - 100); await page.waitForTimeout(300)
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-full-right.png`, clip: { x: vp.width - 400, y: 0, width: 400, height: 60 } })
  if (!narrow) { await setLayout(page, 'split'); await expect(lay).toHaveCount(2) }
})
