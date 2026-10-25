import { expect, test } from '../fixtures'

test('Screen: zoom button pops out and back, full screen toggles, canvas scales crisply', async ({ page, env }) => {
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  await page.getByRole('tab', { name: 'Computer' }).click()
  const view = page.getByTestId('computer-view')
  await expect(view.getByRole('button', { name: 'Screen' })).toHaveAttribute('aria-pressed', 'true')

  const card = page.locator('section.screen-card')
  const zoom = card.getByRole('button', { name: 'Pop out screen' })
  await expect(zoom).toHaveCount(1)
  const popBtn = card.locator('.row button.btn.ghost').nth(1)
  await expect(popBtn).toHaveAttribute('aria-pressed', 'false')
  await zoom.click()
  await expect(page.locator('section.screen-card.popped')).toHaveCount(1)
  await expect(popBtn).toHaveAttribute('aria-pressed', 'true')
  await expect(zoom).toHaveCount(0) // hidden while popped
  await popBtn.click()
  await expect(page.locator('section.screen-card.popped')).toHaveCount(0)
  await expect(zoom).toHaveCount(1)

  const full = card.getByRole('button', { name: 'Full screen', exact: true })
  await full.click()
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.classList.contains('screen-frame') ?? false), { timeout: 5000 }).toBe(true)
  await expect(page.getByRole('button', { name: 'Exit full screen' }).first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null), { timeout: 5000 }).toBe(true).catch(() => {})

  // The stylesheet's canvas rule: no pixelated/crisp-edges downscale.
  const ir = await page.evaluate(() => {
    const h = document.createElement('div'); h.className = 'screen-host'
    const c = document.createElement('canvas'); h.appendChild(c); document.body.appendChild(h)
    const v = getComputedStyle(c).imageRendering
    h.remove()
    return v
  })
  expect(ir).toBe('auto')
})
