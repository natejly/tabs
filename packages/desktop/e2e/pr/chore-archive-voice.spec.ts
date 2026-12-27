import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, SHOWN_CHAT } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { openSessions } from '../stage'

// Voice was archived (git tag archive/voice-2026-11-26): no mic or live-voice button in any composer, no Voice settings page, Shortcuts still there, Meetings still opens.
test.use({ keys: false })
const VOICE = /dictat|microphone|\bmic\b|hands-free|live voice|push to talk|talk mode/i
const SHOTS = process.env.NOVOICE_SHOTS // optional: where to write composer screenshots

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const mkRepo = (name: string) => {
  const d = join(mkdtempSync(join(tmpdir(), 'novoice-')), name); mkdirSync(d)
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) execFileSync('git', a, { cwd: d })
  return d
}
const ENGINES = [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, defaultWorkspace: 'current', models: [{ id: 'default', label: 'Default', isDefault: true }] }]
const stubEngines = (page: Page) => page.addInitScript((list) => {
  const orig = window.fetch.bind(window)
  window.fetch = async (input: any, init?: any) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    if (u.pathname === '/api/claude-code/start-engines') return new Response(JSON.stringify({ engines: list }), { status: 200, headers: { 'content-type': 'application/json' } })
    return orig(input, init)
  }
}, ENGINES)

test('chat composer: no mic, no live-voice button; Send is the only trailing button and the bar has no gap', async ({ page }, info) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const composer = page.locator(`${SHOWN_CHAT} .composer`)
  await expect(composer).toBeVisible()
  await expect(composer.getByRole('button', { name: VOICE })).toHaveCount(0)
  await expect(composer.locator('.voice-mic, .send.voice, .ptt-bar')).toHaveCount(0)
  await expect(composer.getByRole('button', { name: 'Attach files' })).toHaveCount(1)
  const send = composer.getByRole('button', { name: 'Send', exact: true })
  await expect(send).toBeVisible()
  // the send button sits at the card's right edge: nothing is reserved to its left for a mic
  const [c, s] = await Promise.all([composer.boundingBox(), send.boundingBox()])
  expect(c!.x + c!.width - (s!.x + s!.width), 'Send hugs the right padding').toBeLessThan(24)
  expect(info.project.name).toBeTruthy()
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/chat-composer-${info.project.name}.png`, clip: { x: Math.max(0, c!.x - 16), y: Math.max(0, c!.y - 16), width: c!.width + 32, height: c!.height + 32 } }) }
})

test('coding composers (Sessions box and an open session): no mic or live-voice button', async ({ page, env }, info) => {
  test.setTimeout(180_000)
  const repo = mkRepo('novoice-app')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  await stubEngines(page)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await openSessions(page)
  const ncs = page.getByTestId('ncs')
  await expect(ncs).toBeVisible()
  const box = ncs.getByRole('textbox', { name: 'Coding request' })
  await expect(box).toBeVisible()
  await expect(ncs.getByRole('button', { name: VOICE })).toHaveCount(0)
  await expect(ncs.locator('.ncs-mic, .ncs-voice')).toHaveCount(0)
  await expect(ncs.getByRole('button', { name: 'Start coding session' })).toBeVisible()
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await ncs.screenshot({ path: `${SHOTS}/coding-start-composer-${info.project.name}.png` }) }
  await box.fill('Say hello')
  await box.press('Enter')
  const session = page.getByTestId('code-session')
  await expect(session.locator('.ct-owner .ct-bubble')).toContainText('Say hello')
  const bar = session.locator('.ct-composer')
  await expect(bar.locator('textarea')).toBeVisible()
  await expect(bar.getByRole('button', { name: VOICE })).toHaveCount(0)
  await expect(bar.locator('.ct-mic')).toHaveCount(0)
  if (SHOTS) await bar.screenshot({ path: `${SHOTS}/coding-session-composer-${info.project.name}.png` })
})

test('Settings: no Voice page; the Shortcuts page is there with the quick entry shortcut', async ({ page, env }) => {
  await openSettingsPage(page, 'General')
  const nav = page.locator('.set-nav:visible')
  const tabs = (await nav.count()) ? await nav.getByRole('tab').allInnerTexts() : await page.getByLabel('Settings page', { exact: true }).locator('option').allInnerTexts()
  expect(tabs.map((t) => t.trim())).toContain('Shortcuts')
  expect(tabs.some((t) => /voice/i.test(t))).toBe(false)
  await openSettingsPage(page, 'Shortcuts')
  await expect(page.getByRole('heading', { level: 2, name: 'Shortcuts' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Quick entry shortcut/ })).toBeVisible()
  await expect(page.getByText('Customize keybindings')).toBeVisible()
  for (const gone of [/wake word/i, /hey tabby/i, /reply voice/i, /speaking speed/i, /dictate/i, /push-to-talk/i]) await expect(page.locator('.settings-page').getByText(gone)).toHaveCount(0)
  // a stored or linked "voice" page still lands on Shortcuts
  await openSettingsPage(page, 'General')
  await expect(page.getByRole('heading', { level: 2, name: 'Shortcuts' })).toHaveCount(0)
  await env.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#/quick'))!.webContents.send('desktop:navigate', 'settings:voice'))
  await expect(page.getByRole('heading', { level: 2, name: 'Shortcuts' })).toBeVisible()
})

test('Meetings still opens with its transcription and microphone settings', async ({ page }) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.locator('.palette input').fill('Meetings')
  await page.getByRole('option', { name: /^Meetings\b/ }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Meetings' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start meeting' })).toBeVisible()
  await expect(page.getByLabel('Microphone')).toBeVisible()
  await expect(page.getByLabel('Transcription')).toBeVisible() // the local whisper / OpenAI choice moved here with the voice plugin's transcriber slot
})
