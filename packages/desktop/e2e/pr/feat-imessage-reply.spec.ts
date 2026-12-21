import { mkdirSync, writeFileSync } from 'node:fs'
import { call } from '../chatfix'
import { expect, test, SHOWN_CHAT } from '../fixtures'

// iMessage-style reply: the quote is a mini bubble above the owner's reply, once; the answers do not repeat it.
const SHOTS = process.env.IMESSAGE_REPLY_SHOTS
test('reply quote shows once, above the owner reply, and jumps to the original', async ({ page, env }, info) => {
  test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only')
  const q = crypto.randomUUID()
  // The answer to the reply says its text after a reply_to hop back to the earlier message (the shape that repeated the quote on every bubble).
  writeFileSync(env.fakeScript, JSON.stringify({
    first: { match: 'check my canvas', tool: '', input: {}, reply: 'Opening it now.' },
    second: { match: 'fill this application out', steps: [{ tool: 'reply_to', input: { message_id: q } }], final: 'Filled in the form.', tool: '', input: {} },
  }))
  const bot = await call(env, 'POST', '/api/agents', { name: 'Quote Bot' })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail').getByRole('button', { name: 'Quote Bot', exact: true }).click()
  await call(env, 'POST', '/api/sendPrompt', { agentId: bot.id, text: 'use browser to check my canvas', messageId: q })
  await expect(page.locator(`${SHOWN_CHAT} .assistant`).filter({ hasText: 'Opening it now.' })).toBeVisible({ timeout: 30_000 })
  await call(env, 'POST', '/api/sendPrompt', { agentId: bot.id, text: 'fill this application out', messageId: crypto.randomUUID(), replyTo: q })
  await expect(page.locator(`${SHOWN_CHAT} .assistant`).filter({ hasText: 'Filled in the form.' })).toBeVisible({ timeout: 30_000 })

  const lines = page.locator(`${SHOWN_CHAT} .transcript .quote-line`)
  await expect(lines).toHaveCount(1)
  await expect(page.locator(`${SHOWN_CHAT} .msg-user .quote-line`)).toHaveText('use browser to check my canvas')
  await expect(page.locator(`${SHOWN_CHAT} .assistant .quote-line`)).toHaveCount(0)
  // the mini bubble sits above the reply bubble, outside it
  const [mini, bub] = [await lines.boundingBox(), await page.locator(`${SHOWN_CHAT} .msg-user .bubble.user`).filter({ hasText: 'fill this application out' }).boundingBox()]
  expect(mini!.y + mini!.height).toBeLessThanOrEqual(bub!.y)

  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/reply-${info.project.name}.png` }) }
  await lines.click()
  await expect(page.locator(`#entry-${q}`)).toHaveClass(/entry-flash/)

  // composer preview is the same small bubble with a cancel
  await page.locator(`${SHOWN_CHAT} .assistant`).filter({ hasText: 'Filled in the form.' }).hover()
  await page.locator(`${SHOWN_CHAT} .assistant`).filter({ hasText: 'Filled in the form.' }).getByRole('button', { name: 'Reply' }).click()
  await expect(page.locator('.reply-chip .reply-mini')).toHaveText('Filled in the form.')
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/composer-${info.project.name}.png` })
  await page.getByRole('button', { name: 'Cancel reply' }).click()
  await expect(page.locator('.reply-chip')).toHaveCount(0)
})
