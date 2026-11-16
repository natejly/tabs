import { expect, test } from '../fixtures'
import { mkdirSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'

// CREW_SHOTS=<dir> saves screenshots (suffixed with the project theme); CREW_PERF=<file.json> runs the CPU measurement (slow, wants a quiet machine).
const SHOTS = process.env.CREW_SHOTS
const PERF = process.env.CREW_PERF

// The harness's light project does not apply the seeded theme on this machine (wt-iconround fails the same way), so both themes run in the dark project and switch the setting live.
async function setTheme(page: Page, env: { url: string; token: string }, t: 'dark' | 'light') {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify({ ...(await (await fetch(`${env.url}/api/settings`, { headers: h })).json() as object), theme: t }) })
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(t)
}
const THEMES = ['dark', 'light'] as const

async function openNewBot(page: Page) {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'New bot', exact: true }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('button', { name: /Skip/ }).click()
  return dlg
}

test('rail Bots are Crewmates with a variant that follows the app theme', async ({ page, env, theme: project }) => {
  const svgs = page.locator('.rail .crewmate')
  await expect.poll(() => svgs.count()).toBeGreaterThan(10)
  expect(await svgs.nth(2).getAttribute('aria-label')).toMatch(/\w/)
  for (const theme of THEMES) {
    await setTheme(page, env, theme)
    // dark = outline (body path draws a ring: two subpaths), light = solid (one)
    await expect.poll(() => page.locator('.rail .crewmate [data-c="body"]').first().evaluate((el) => (el.getAttribute('d')!.match(/M/g) ?? []).length)).toBe(theme === 'dark' ? 2 : 1)
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(800); await page.locator('.rail').screenshot({ path: `${SHOTS}/rail-${theme}.png` })  }
  }
  await setTheme(page, env, project) // back to the project's theme: the worker (and its seed) is shared
})

test('chat header shows the Bot as a Crewmate', async ({ page, env, theme: project }) => {
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill('Bot 07'); await page.keyboard.press('Enter')
  await expect(page.locator('.composer')).toBeVisible()
  const id = page.locator('[data-testid="chat-identity"] .crewmate, .chat-head .crewmate').first()
  await expect(id).toBeVisible()
  for (const theme of THEMES) {
    await setTheme(page, env, theme)
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(800); await page.screenshot({ path: `${SHOTS}/chat-${theme}.png`, clip: { x: 0, y: 0, width: 900, height: 140 } }) }
  }
  await setTheme(page, env, project) // back to the project's theme: the worker (and its seed) is shared
})

// One chat per Bot: a Bot's only chat already holds its setup turn, so the empty greeting can no longer be reached from the UI (it needed a new thread). Needs a seeded empty Bot.
test.fixme('empty thread: the Bot greets first with a Crewmate and a suggestion list, UI only', async ({ page, env, theme: project }) => {
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill('Throwaway'); await page.keyboard.press('Enter')
  await expect(page.locator('.composer textarea[placeholder^="Message Throwaway"]')).toBeVisible()
  // Enter opened the Bot's Main chat (#828), which holds the setup turn; the empty ⌘N box offers "New thread with <this Bot>" (the header's New thread button went with #836)
  await page.keyboard.press('ControlOrMeta+n')
  await page.getByRole('option', { name: /New thread with Throwaway/ }).click()
  const g = page.getByTestId('bot-greeting')
  await expect(g).toBeVisible()
  await expect(g).toContainText("Hi, I'm Throwaway. What can I help you with?")
  await expect.poll(async () => Math.round((await g.locator('.crewmate').boundingBox())!.width)).toBe(40) // the entrance scale shrinks the box for ~480ms
  await expect(page.getByText(/No messages with/)).toHaveCount(0)
  const opts = g.locator('button.greet-opt')
  expect(await opts.count()).toBeGreaterThanOrEqual(3)
  expect((await opts.first().boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await opts.first().click()
  await expect(page.getByRole('textbox', { name: 'Message' })).not.toHaveValue('')
  for (const theme of THEMES) {
    await setTheme(page, env, theme)
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(800); await page.screenshot({ path: `${SHOTS}/window-${theme}.png` }) }
  }
  await setTheme(page, env, project) // back to the project's theme: the worker (and its seed) is shared
})

test('Bot editor: shape, color and mood pickers drive the live preview and persist as owner-chosen', async ({ page, env, theme: project }) => {
  const dlg = await openNewBot(page)
  await dlg.getByLabel('Name', { exact: true }).fill('Crew Tester')
  await expect(dlg.getByRole('radiogroup', { name: 'Avatar shape' }).getByRole('radio')).toHaveCount(8)
  await expect(dlg.getByRole('radiogroup', { name: 'Avatar color' }).getByRole('radio')).toHaveCount(6)
  await dlg.getByRole('radio', { name: 'Hex', exact: true }).click()
  await dlg.getByRole('radio', { name: 'Coral', exact: true }).click()
  await expect(dlg.getByRole('radio', { name: 'Hex', exact: true })).toHaveAttribute('aria-checked', 'true')
  await expect(dlg.locator('.crew-preview svg')).toHaveAttribute('aria-label', 'Crew Tester, idle')
  await expect(dlg.getByText('Preview a mood')).toBeVisible()
  await expect(dlg.getByRole('button', { name: 'Idle', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(dlg.getByText('Pattern', { exact: true })).toHaveCount(0)
  await dlg.getByRole('button', { name: 'Sleepy', exact: true }).click()
  await expect(dlg.locator('.crew-preview svg')).toHaveAttribute('aria-label', 'Crew Tester, sleepy')
  await expect(dlg.locator('.crew-preview [data-c="body"]')).toHaveAttribute('d', /M/)
  for (const theme of THEMES) {
    await setTheme(page, env, theme)
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(1200); await dlg.screenshot({ path: `${SHOTS}/editor-${theme}.png` }) }
  }
  await setTheme(page, env, project) // back to the project's theme: the worker (and its seed) is shared
  await dlg.getByRole('button', { name: 'Create' }).click()
  await expect(dlg).toHaveCount(0)
  type A = { name: string; avatar?: { mate?: { shape: string; color: string } }; avatarBy?: string }
  const j = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as A[] | { agents: A[] }
  const a = (Array.isArray(j) ? j : j.agents).find((x) => x.name === 'Crew Tester')
  expect(a?.avatar?.mate).toEqual({ shape: 'hex', color: 'coral' })
  expect(a?.avatarBy).toBe('owner')
})

// CPU: percentCPUUsage is since the last call, so each window is one call to reset and one to read.
type Sample = { total: number; Tab: number; GPU: number; Browser: number }
const sample = (env: { app: import('@playwright/test').ElectronApplication }): Promise<Sample> => env.app.evaluate(({ app }) => {
  const m = app.getAppMetrics(), by = (t: string) => m.filter((p) => p.type === t).reduce((s, p) => s + p.cpu.percentCPUUsage, 0)
  return { total: m.reduce((s, p) => s + p.cpu.percentCPUUsage, 0), Tab: by('Tab'), GPU: by('GPU'), Browser: by('Browser') }
})
test('perf: idle with the full rail visible, and the 30x48px + 1x160px scene', async ({ page, env, theme: project }) => {
  test.skip(!PERF, 'set CREW_PERF=<output file> to run')
  test.setTimeout(600_000)
  const run = async (scenario: string) => {
    const out: Sample[] = []
    for (let round = 0; round < 3; round++) {
      await sample(env); await page.waitForTimeout(10_000)
      out.push(await sample(env))
    }
    const mean = (k: keyof Sample) => out.reduce((s, x) => s + x[k], 0) / out.length
    return { scenario, rounds: out, mean: { total: mean('total'), Tab: mean('Tab'), GPU: mean('GPU'), Browser: mean('Browser') } }
  }
  const results = []
  await page.keyboard.press('ControlOrMeta+n'); await page.locator('.palette input').fill('Bot 07'); await page.keyboard.press('Enter')
  await expect(page.locator('.composer')).toBeVisible()
  await page.mouse.move(1500, 900)
  await page.waitForTimeout(3000)
  results.push(await run('rail-idle'))
  if (process.env.CREW_SCENE) {
    await page.evaluate(() => { location.hash = '#crew-perf' })
    await page.locator('#crew-perf').waitFor()
    await page.waitForTimeout(3000)
    results.push(await run('scene-30x48+160'))
  }
  writeFileSync(PERF!, JSON.stringify(results, null, 2))
})
