import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

const STOCK = /^(on it|working on it|checking now|working on it in the main chat)[.!…]*$/i

const send = async (page: Page, text: string) => {
  const box = page.locator('.composer textarea')
  await box.fill(text)
  await box.press('Enter')
}

type Sample = { working: boolean; status: string; texts: string[] }

async function watch(page: Page, done: (s: Sample) => boolean, ms = 25_000): Promise<Sample[]> {
  const samples: Sample[] = []
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const s = await page.evaluate(() => ({
      working: document.querySelectorAll('.typing-row').length > 0,
      status: (document.querySelector('.activity-line')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      texts: [...document.querySelectorAll('.assistant .md')].map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean),
    }))
    samples.push(s)
    if (done(s)) return samples
    await new Promise((r) => setTimeout(r, 40))
  }
  return samples
}

test('normal chat shows the status line until the reply and no stock status line', async ({ page, env }) => {
  // The first reply is the new-Bot greeting, so this needs a Bot nobody has written to: Bot 01 is shared, and specs that now run to the end (fix-qa-1026, skip-confirm) leave replies in it.
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const id = (await (await fetch(`${env.url}/api/agents`, { method: 'POST', headers: h, body: JSON.stringify({ name: 'Ackfix Bot' }) })).json() as { id: string }).id
  try {
    await page.evaluate(() => window.desktop.setDevMode(false))
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill('Ackfix Bot')
    await page.keyboard.press('Enter')
    await expect(page.locator('.composer textarea')).toBeVisible()
    await expect(page.locator('.assistant')).toContainText('You were just', { timeout: 20_000 })
    await expect(page.locator('.typing-row')).toHaveCount(0)

    const marker = 'ackfix-marker'
    await send(page, marker)
    const samples = await watch(page, (s) => s.texts.some((t) => t.includes(marker)))
    const seen = samples.findIndex((s) => s.texts.some((t) => t.includes(marker)))
    expect(seen, `the reply shows up ${JSON.stringify(samples.at(-1))}`).toBeGreaterThanOrEqual(0)
    expect(samples.slice(0, seen).some((s) => s.working), 'the status line shows before the reply').toBe(true)
    expect(samples.every((s) => !STOCK.test(s.status))).toBe(true)
    expect(samples.every((s) => !s.texts.some((t) => STOCK.test(t)))).toBe(true)
    await expect(page.locator('.typing-row')).toHaveCount(0)
    await expect(page.locator('.transcript')).toContainText(marker)
  } finally { await fetch(`${env.url}/api/agents/${id}`, { method: 'DELETE', headers: h }) }
})
