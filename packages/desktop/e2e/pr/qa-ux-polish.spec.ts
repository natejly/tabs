import { expect, test, openBotChat } from '../fixtures'

// The Stage divider is keyboard-resizable but showed no sign of focus beyond a faint line.
test('Stage divider: focus shows a solid cue and arrows resize', async ({ page }, ti) => {
  test.skip(ti.project.name.startsWith('small'), 'the Stage and chat take turns at 900px: no divider')
  await openBotChat(page, 'Bot 01')
  await page.keyboard.press('ControlOrMeta+Shift+i') // Details: a New tab (what ⌘I opens now) keeps focus in its field, so Tab never reaches the divider
  const d = page.locator('.stage-divider[aria-label="Resize Stage"]')
  await d.focus()
  await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab') // focus-visible needs a keyboard focus
  await expect.poll(() => d.evaluate((e) => getComputedStyle(e, '::after').opacity)).toBe('1') // the fade-in finishes
  const x0 = (await d.boundingBox())!.x
  await page.keyboard.press('ArrowLeft')
  await expect.poll(async () => (await d.boundingBox())!.x).toBeLessThan(x0)
})

// Title and hint ran together ("Logins (cookies)Keeps you signed in...") after the Checkbox primitive wrapped the label.
test('Chrome import: each choice shows its hint under the title', async ({ page, env, size }) => {
  await page.keyboard.press('ControlOrMeta+,')
  await page.getByRole('button', { name: 'Run setup again' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('button', { name: 'Continue' }).click()
  await dlg.getByRole('button', { name: 'Continue' }).click()
  const strong = dlg.locator('.cis-want strong').first()
  const hint = dlg.locator('.cis-want .cis-s').first()
  try {
    if (size.width <= 900) { await expect(hint).toBeHidden(); await expect(strong).toBeVisible(); return } // the compact setup (900px or less) drops the hints so the step fits; the title stays
    await expect(hint).toBeVisible()
    expect((await hint.boundingBox())!.y, 'hint sits below the title').toBeGreaterThan((await strong.boundingBox())!.y + 8)
  } finally {
    await fetch(env.url + '/api/onboarding/complete', { method: 'POST', headers: { authorization: `Bearer ${env.token}` } }) // the wizard would cover every later spec
    await page.reload()
  }
})
