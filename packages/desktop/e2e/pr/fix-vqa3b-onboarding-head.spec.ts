import { expect, test } from '../fixtures'

const SHOT = process.env.SHOT_PREFIX ?? 'after'
// The wizard's mascot + headline were centred as a group, so the mascot jumped sideways on every step, and the iPhone rows had no card.
test('onboarding: the mascot sits at the same x on every card step; the iPhone step uses cards', async ({ page, env, boot }) => {
  await fetch(env.url + '/api/onboarding/reset', { method: 'POST', headers: { authorization: `Bearer ${env.token}` } })
  await boot()
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByText('A body takes shape')).toBeVisible()
  await dlg.getByRole('button', { name: 'Skip step', exact: true }).click()
  const xs: number[] = []
  for (const title of ['Plug in your apps', 'Permissions', 'iPhone', 'A quick look around']) {
    await expect(dlg.getByRole('heading', { name: title })).toBeVisible()
    await page.waitForTimeout(500)
    xs.push(Math.round((await dlg.locator('.ob-head').boundingBox())!.x))
    if (title === 'iPhone') {
      await expect(dlg.locator('.ob-list > .card')).toHaveCount(2)
      await page.screenshot({ path: `/Users/natejly/Desktop/personal-agent/qa-shots/vqa3-b/${SHOT}-ob-phone.png` })
    }
    const next = dlg.getByRole('button', { name: 'Skip step', exact: true })
    if (await next.isVisible()) await next.click()
  }
  expect(new Set(xs).size, `head x per step: ${xs}`).toBe(1)
  await fetch(env.url + '/api/onboarding/complete', { method: 'POST', headers: { authorization: `Bearer ${env.token}` } })
})
