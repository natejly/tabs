import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { devOn } from '../devMode'
import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'

const SHOTS = process.env.DT_SHOTS ?? '/tmp/claude-1001/dots-text'
mkdirSync(SHOTS, { recursive: true })

// The typing dots belong to streamed reply text only. Thinking, tool calls and waits show the Crewmate (Presence) and its status line.
// Scripted model: thinking, a tool call, text, a tool call, text. The pauses keep each non-text stretch up long enough to look at.
const FLOW = [
  { think: { text: 'Considering what the owner is asking for', ms: 1500 }, tool: 'calendar_list' },
  { pauseMs: 2500, say: { text: 'First part of the answer is streaming in right now word by word', ms: 2200 }, tool: 'calendar_list' },
  { pauseMs: 2500, say: { text: 'Second part follows as the closing reply with a few more words', ms: 2200 } },
]

/** Samples the chat every 40ms: which indicator is up (D dots, P Presence, - neither), plus whether the held reply text is visible. */
async function record(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __tl: string[]; __stop?: () => void }
    w.__tl = []
    const id = setInterval(() => {
      const d = document.querySelectorAll('[data-testid=stream-dots]').length, p = document.querySelectorAll('.presence').length
      w.__tl.push(d && p ? 'X' : d ? 'D' : p ? 'P' : '-')
    }, 40)
    w.__stop = () => clearInterval(id)
  })
}
const timeline = (page: Page) => page.evaluate(() => { const w = window as unknown as { __tl: string[]; __stop: () => void }; w.__stop(); return w.__tl.join('') })

async function run(page: Page, env: { fakeScript: string }, bot: string, shots?: string) {
  const dots = page.getByTestId('stream-dots'), presence = page.locator('.presence')
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(bot)
  await page.keyboard.press('Enter')
  const box = page.getByPlaceholder(`Message ${bot}`)
  await expect(box).toBeVisible()
  await record(page)
  await box.fill('dt-flow')
  await box.press('Enter')
  // Thinking: the character, no dots.
  await expect(presence).toBeVisible({ timeout: 15_000 })
  await expect(dots).toHaveCount(0)
  // First text: dots, no character.
  await expect(dots).toBeVisible({ timeout: 15_000 })
  await expect(presence).toHaveCount(0)
  if (shots) await page.screenshot({ path: `${SHOTS}/${shots}-text-streaming.png` })
  // The tool call between the two texts: the character is back, the dots are gone.
  await expect(presence).toBeVisible({ timeout: 15_000 })
  await expect(dots).toHaveCount(0)
  if (shots) { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/${shots}-tool-call.png` }) }
  await expect(dots).toBeVisible({ timeout: 15_000 })
  await expect(dots).toHaveCount(0, { timeout: 15_000 })
  const tl = await timeline(page)
  expect(tl, 'never both at once').not.toContain('X')
  const phases = tl.replace(/-/g, '').replace(/(.)\1+/g, '$1')
  expect(phases, `thinking P, text D, tool P, text D (timeline ${phases})`).toMatch(/^PDPDP?$/)
}

test('plain mode: no dots while thinking or in tool calls, dots while text streams (held), Presence during tools', async ({ page, env, theme }) => {
  test.setTimeout(120_000)
  const raw = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(raw), 'dt-flow': { match: 'dt-flow', flow: FLOW } }))
  try {
    await run(page, env, 'Bot 08', `${theme}-plain`)
    await expect(page.getByText('Second part follows as the closing reply')).toBeVisible()
  } finally { writeFileSync(env.fakeScript, raw) }
})

test('Dev mode: the same rule, with the text visible as it streams', async ({ page, env }) => {
  test.setTimeout(120_000)
  const raw = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(raw), 'dt-flow': { match: 'dt-flow', flow: FLOW } }))
  try {
    await devOn(page)
    await run(page, env, 'Bot 09')
    await expect(page.getByText('Second part follows as the closing reply')).toBeVisible()
  } finally { writeFileSync(env.fakeScript, raw) }
})
