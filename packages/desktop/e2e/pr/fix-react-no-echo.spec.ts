import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'

// A Bot that reacts 👍 and then says "👍" shows the reaction on the owner's bubble and no Bot bubble. Mocked model only.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/react-no-echo'
const TAG = process.env.SHOT_TAG ?? 'after'

test('a reaction is the whole reply: no echo bubble', async ({ page, env }) => {
  test.skip(test.info().project.name !== 'large-dark', 'large-dark only')
  mkdirSync(SHOTS, { recursive: true })
  const before = readFileSync(env.fakeScript, 'utf8')
  try {
    writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'rne': { match: 'sounds good thanks', steps: [{ tool: 'react', input: { emoji: '👍' } }], final: '👍' } }))
    await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
    const box = shownChat(page).box
    await box.fill('sounds good thanks')
    await box.press('Enter')
    await expect(page.locator('.reaction-pill.bot', { hasText: '👍' })).toBeVisible()
    await expect.poll(async () => (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).ok).toBe(true)
    await page.waitForTimeout(2500) // the final round's text lands after the reaction
    const tr = page.locator(`${SHOWN_CHAT} .transcript`).first()
    await expect(tr.getByText('sounds good thanks')).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/${TAG}.png` })
    await expect(tr.locator('.bot-item', { hasText: '👍' }), 'no Bot bubble holding just the emoji').toHaveCount(0)
  } finally { writeFileSync(env.fakeScript, before) }
})
