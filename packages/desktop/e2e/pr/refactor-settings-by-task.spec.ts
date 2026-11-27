import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openBotEditor, openBotSettings, openSettingsPage, openUsage } from '../settingsNav'

const PLAIN = ['General', 'Models', 'Safety', 'Connections', 'Voice & shortcuts', 'Advanced']
const DEV = ['Agent tuning', 'Engines & Macs', 'Server & logs']

const openSettings = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true }).click()
const tab = (page: Page, name: string) => page.locator('.set-nav').getByRole('tab', { name, exact: true }).click()
const setDev = async (page: Page, on: boolean) => {
  await page.evaluate((v) => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(v), on)
  await page.reload()
  await page.locator('.rail').waitFor()
}
const palette = async (page: Page, q: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(q)
}
const halted = async (env: { url: string; token: string }) =>
  ((await (await fetch(`${env.url}/api/settings`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { halted?: boolean }).halted === true

test('six plain tabs, Dev adds its group of three, and every old page id still opens its new home', async ({ page, env }) => {
  await openSettings(page)
  const names = () => page.locator('.set-nav [role=tab]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  expect(await names()).toEqual(PLAIN)
  await setDev(page, true)
  await openSettings(page)
  expect(await names()).toEqual([...PLAIN, ...DEV])
  // Dev mode adds detail: Server & logs holds the loop log and Raw health with its 24 h counters (no link hop any more).
  await tab(page, 'Server & logs')
  await expect(page.getByRole('region', { name: 'Raw health' })).toBeVisible()
  await expect(page.getByText('Crashes (24 h)')).toBeVisible()
  // Old deep links resolve through the aliases.
  const nav = (target: string) => env.app.evaluate(({ BrowserWindow }, t) => {
    BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.webContents.send('desktop:navigate', t)
  }, target)
  for (const [old, now] of [['health', 'Server & logs'], ['models', 'Models'], ['usage', 'Models'], ['voice', 'Voice & shortcuts'], ['activity', 'Safety']]) {
    await nav(`settings:${old}`)
    await expect(page.locator('.set-nav').getByRole('tab', { name: now, exact: true }), old).toHaveAttribute('aria-selected', 'true')
  }
  await nav('settings:memory') // memory is the Memory tab of the Bot editor now
  await expect(page.getByRole('tab', { name: 'Memory', exact: true })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await setDev(page, false)
})

test('General holds get started, look and feel, the menu bar and the browser; timezone and Dev mode are on Advanced; resume, phone alerts and check-ins live elsewhere', async ({ page }) => {
  await openSettings(page)
  await tab(page, 'General')
  await expect(page.getByRole('button', { name: 'Run setup again' })).toBeVisible() // Get started sits at the top of General (#961)
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible() // Appearance is the Look and feel card here
  await expect(page.getByRole('combobox', { name: 'Timezone' })).toHaveCount(0)
  await expect(page.getByRole('switch', { name: 'Dev mode' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Voice', exact: true })).toHaveCount(0)
  for (const n of ['Notifications', 'Check-ins', 'Quick checks', 'Save long replies as files', 'Let other apps start routines', 'Commands on this Mac']) {
    await expect(page.locator('.settings-page').getByLabel(n, { exact: true }), n).toHaveCount(0) // not the Notifications nav tab
  }
  await expect(page.getByRole('button', { name: 'Stop all' })).toHaveCount(0)
  await expect(page.locator('section[aria-label="Logins"]')).toHaveCount(0) // Shared with Bots, in Browser
  await tab(page, 'Advanced')
  await expect(page.getByRole('combobox', { name: 'Timezone' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Unfinished work' })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Dev mode' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Run setup again' })).toHaveCount(0) // moved to General
})

test('Connections holds one Phone alerts card; check-ins are on the Bot; the meeting cards and Run now are Dev mode', async ({ page }) => {
  await openSettings(page)
  await tab(page, 'Connections')
  const card = page.getByRole('region', { name: 'Phone alerts', exact: true })
  await expect(card.getByRole('switch', { name: 'Notifications' })).toBeVisible()
  await expect(card.getByText('Install ntfy on your phone')).toBeVisible()
  await openBotSettings(page, 'routines')
  await expect(page.getByLabel('Morning note')).toHaveCount(0) // folded into the morning briefing
  await expect(page.getByRole('switch', { name: 'Check-ins' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Run now' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await setDev(page, true)
  await openSettings(page)
  await tab(page, 'Engines & Macs') // the briefings card is in the Meetings app detail
  await page.getByRole('region', { name: 'Built-in features', exact: true }).getByRole('button', { name: /Meetings/ }).click()
  await expect(page.getByRole('region', { name: 'Before meetings', exact: true })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Send a card before meetings' })).toBeVisible() // the card has its rows, not just a heading
  await expect(page.getByRole('combobox', { name: 'Lead time' })).toHaveCount(0) // meeting rows show once the card is on
  await openBotSettings(page, 'routines')
  await expect(page.getByRole('button', { name: 'Run now' })).toBeVisible()
  await page.keyboard.press('Escape')
  await setDev(page, false)
})

test('Routines are on the Bot editor, not in a table; Stop all marks a paused routine on its row', async ({ page, env }) => {
  await openSettings(page)
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Bots', exact: true })).toHaveCount(0)
  // A routine that Stop all paused says so on its row.
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const made = await fetch(`${env.url}/api/routines`, { method: 'POST', headers, body: JSON.stringify({ agentId: env.throwaway, name: 'Paused by halt check', prompt: 'hello', trigger: { kind: 'cron', cron: '0 9 * * *' } }) })
  expect(made.ok, await made.clone().text()).toBe(true)
  await fetch(`${env.url}/api/stop-all`, { method: 'POST', headers })
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBotEditor(page, env.throwaway, 'Routines')
  await expect(page.locator('li', { hasText: 'Paused by halt check' }).getByText('Paused by Stop all')).toBeVisible()
  await fetch(`${env.url}/api/resume`, { method: 'POST', headers, body: JSON.stringify({ resumeHaltPaused: true }) })
})

test('Voice holds voice, dictation, instant commands; the notch is on General; voice engines are Dev only', async ({ page }) => {
  await openSettings(page)
  await tab(page, 'Voice & shortcuts')
  const voice = page.getByRole('region', { name: 'Voice', exact: true })
  await expect(voice).toBeVisible()
  await expect(page.locator('[data-setting="voice.dictate"]').getByRole('switch', { name: 'Dictate anywhere' })).toBeVisible()
  await expect(page.locator('[data-setting="voice.commands"]').getByRole('switch', { name: 'Instant commands' })).toBeVisible()
  await expect(page.getByLabel('Dictation')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Voice engines', exact: true })).toHaveCount(0)
  await tab(page, 'General') // the menu bar pill (notch) sits with Appearance
  await expect(page.getByRole('region', { name: 'Menu bar pill', exact: true })).toBeVisible()
  await setDev(page, true)
  await openSettings(page)
  await tab(page, 'Engines & Macs') // Voice engines is a section of the Dev engines page
  await expect(page.getByRole('region', { name: 'Voice engines', exact: true })).toBeVisible()
  await setDev(page, false)
})

test('Models: providers, then models, then spending; per-Bot model is on the Bot editor; power rows are on Advanced', async ({ page, env }) => {
  await openSettings(page)
  await tab(page, 'Models')
  const heads = await page.locator('.settings-page h2.sec-title').allTextContents()
  const at = (h: string) => heads.findIndex((x) => x.startsWith(h))
  expect(['Models', 'Connect', 'Spending'].map(at).every((i, k, a) => i >= 0 && (k === 0 || i > a[k - 1]!)), heads.join(' | ')).toBe(true)
  await expect(page.getByRole('combobox', { name: 'Bot 01 model' })).toHaveCount(0) // per-Bot models are on the Bot
  const pick = await page.getByRole('combobox', { name: 'Main model', exact: true }).boundingBox()
  const card = await page.getByRole('region', { name: 'Models', exact: true }).boundingBox()
  expect(pick!.x + pick!.width, 'Main model picker stays inside its card').toBeLessThanOrEqual(card!.x + card!.width)
  await expect(page.getByLabel('Models on this Mac')).toHaveCount(0) // stays Dev
  for (const n of ['Backup model', 'Thinking effort']) await expect(page.getByLabel(n, { exact: true })).toHaveCount(0)
  await tab(page, 'Advanced')
  await expect(page.getByLabel('Thinking effort')).toBeVisible()
  await expect(page.getByLabel('Backup model', { exact: true })).toHaveCount(0) // Dev mode, on Engines & Macs
  // A Bot with its own model shows it in its editor; choosing "Use default" there clears it.
  await tab(page, 'Models')
  const mainOpts = () => page.getByRole('combobox', { name: 'Main model', exact: true }).locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter(Boolean))
  await expect.poll(async () => (await mainOpts()).length, { message: 'the model list loads a beat after the page' }).toBeGreaterThan(0)
  const own = (await mainOpts())[0]!
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bot = ((await (await fetch(`${env.url}/api/agents`, { headers: h })).json()) as { id: string; name: string }[]).find((x) => x.name === 'Bot 01')!
  await fetch(`${env.url}/api/agents/${bot.id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ model: own }) })
  await page.reload(); await page.locator('.rail').waitFor()
  await openBotEditor(page, bot.id, 'General')
  const editor = page.getByRole('dialog')
  await editor.getByText('More', { exact: true }).click() // closed for an existing Bot; click waits for the editor (a count() check raced it)
  await expect(editor.getByRole('combobox', { name: 'Model', exact: true })).toHaveValue(own)
  await editor.getByRole('combobox', { name: 'Model', exact: true }).selectOption('')
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => ((await (await fetch(`${env.url}/api/agents`, { headers: h })).json()) as { id: string; model?: string }[]).find((x) => x.id === bot.id)?.model ?? '').toBe('')
})

test('Setup checklist (Dev mode, Engines & Macs): Phone access reports and links to Connections; settings:advanced/server opens Server & logs', async ({ page, env }) => {
  await setDev(page, true)
  await openSettings(page)
  await tab(page, 'Engines & Macs')
  const setup = page.getByRole('region', { name: 'Setup', exact: true })
  await expect(setup.getByText('Bot computers', { exact: true })).toBeVisible()
  // Phone access Off / not installed / not connected is gray, not a red failure.
  const phone = setup.locator('.field', { hasText: 'Phone access' }).first()
  await expect(phone).toBeVisible()
  await expect(phone).not.toContainText('Checking')
  const line = (await phone.textContent()) ?? ''
  if (/Off|not installed|not connected/.test(line)) {
    await expect(phone.locator('.dot')).toHaveClass(/idle/)
    await expect(phone.locator('.dot.bad')).toHaveCount(0)
    await phone.getByRole('button', { name: 'Set up' }).click()
    await expect(page.locator('.set-nav').getByRole('tab', { name: 'Connections', exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('region', { name: 'Pair a phone', exact: true })).toBeVisible()
  }
  // Nothing set up is not a fault: the image row waits gray, never red.
  await tab(page, 'Engines & Macs')
  await expect(setup.locator('.field', { hasText: 'Bot computer setup' }).locator('.dot.bad')).toHaveCount(0)
  await env.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.webContents.send('desktop:navigate', 'settings:advanced/server')
  })
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Server & logs', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText('Current server')).toBeVisible()
  await setDev(page, false)
})

test('Safety: Stop all, What Bots can do, Your data; Commands on this Mac and Your rules are Dev mode; other-app starts are on Advanced; a Bot that never asks is changed in its editor', async ({ page, env }) => {
  await openSettings(page)
  await tab(page, 'Safety')
  const heads = await page.locator('.settings-page h2.sec-title').allTextContents()
  const at = (h: string) => heads.findIndex((x) => x.startsWith(h))
  expect(['Stop everything', 'What Bots can do', 'Your data'].map(at).every((i, k, a) => i >= 0 && (k === 0 || i > a[k - 1]!)), heads.join(' | ')).toBe(true)
  await expect(page.locator('[data-setting="health.kill-switch"]').getByRole('button', { name: 'Stop all' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Commands on this Mac' })).toHaveCount(0) // Dev mode
  await expect(page.getByRole('region', { name: 'Your rules', exact: true })).toHaveCount(0)
  await tab(page, 'Advanced')
  await expect(page.getByRole('switch', { name: 'Let other apps start routines' })).toBeVisible()
  await setDev(page, true)
  await openSettings(page)
  await tab(page, 'Agent tuning')
  const fine = page.getByRole('region', { name: 'Approvals by area', exact: true })
  await expect(fine.getByRole('combobox', { name: 'Commands on this Mac' })).toBeVisible()
  // Commands on this Mac keeps its confirm flow: Always allow stays disabled until "I understand".
  await fine.getByRole('combobox', { name: 'Commands on this Mac' }).selectOption('always')
  await expect(page.getByRole('button', { name: 'Always allow' })).toBeDisabled()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('switch', { name: 'Let other apps start routines' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Your rules', exact: true })).toBeVisible()
  await setDev(page, false)
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const r = await fetch(`${env.url}/api/agents/${env.throwaway}`, { method: 'PATCH', headers, body: JSON.stringify({ skipPermissions: true }) })
  expect(r.ok, await r.clone().text()).toBe(true)
  await page.reload()
  await page.locator('.rail').waitFor()
  // Turning it off happens in the Bot editor.
  await openBotEditor(page, env.throwaway, 'General')
  await page.getByRole('dialog').getByText('More', { exact: true }).click()
  await page.getByRole('dialog').getByLabel('Permission level').selectOption('ask') // Ask first clears skipPermissions
  await page.keyboard.press('Escape')
  await expect.poll(async () => ((await (await fetch(`${env.url}/api/agents`, { headers })).json()) as { id: string; skipPermissions?: boolean }[]).find((a) => a.id === env.throwaway)?.skipPermissions ?? false, { message: 'the select saves through the API a beat later' }).toBe(false)
})

test('plain mode shows your own controls: no appearance extras, usage by Bot, helper text', async ({ page }) => {
  await openSettings(page)
  await tab(page, 'General')
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible()
  await expect(page.locator('.settings-page .more-toggle')).toHaveCount(0) // no More group on General: radius, chat width and bubbles were removed (one fixed look)
  for (const n of ['Corner radius', 'Chat width', 'Message bubbles']) await expect(page.getByLabel(n, { exact: true })).toHaveCount(0)
  await tab(page, 'Models')
  await expect(page.getByText("Used by every Bot that doesn't have its own model. Change a Bot's own model in its settings.")).toBeVisible()
  await openUsage(page)
  await expect(page.getByRole('columnheader', { name: 'Bot' }).first()).toBeVisible()
})

test('palette: Memory lands on the Bot editor Memory tab, Voice lands on Voice, Stop all and Resume work', async ({ page, env }) => {
  await palette(page, 'memory')
  await page.getByRole('option', { name: /^Memory\b/ }).first().click() // the ⌘N box row's name carries its shortcut or verb hint
  await expect(page.getByRole('tab', { name: 'Memory', exact: true })).toHaveAttribute('aria-selected', 'true') // Memory is on each Bot now
  await page.keyboard.press('Escape')

  await palette(page, 'voice')
  await page.getByRole('option', { name: /^Voice\b/ }).first().click()
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Voice & shortcuts', exact: true })).toHaveAttribute('aria-selected', 'true')

  expect(await halted(env)).toBe(false)
  await palette(page, 'stop all')
  await page.getByRole('option', { name: /^Stop all\b/ }).first().click()
  await expect.poll(() => halted(env)).toBe(true)
  await palette(page, 'resume')
  await page.getByRole('option', { name: /^Resume\b/ }).first().click()
  const confirm = page.getByRole('dialog').getByRole('button', { name: /^Resume \d+ routine/ })
  if (await confirm.isVisible({ timeout: 1500 }).catch(() => false)) await confirm.click()
  await expect.poll(() => halted(env)).toBe(false)
})

test('cheat sheet lists Stop all; the composer Model picker is visible in plain mode', async ({ page }) => {
  await palette(page, 'keyboard shortcuts')
  await page.getByRole('option', { name: /^Keyboard shortcuts\b/ }).first().click()
  await expect(page.locator('.cheat-row', { hasText: 'Stop all' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('.rail-bot').first().click()
  await expect(page.getByRole('group', { name: 'Model and mode' }).getByRole('button', { name: /^Model: / })).toBeVisible()
})

test('screenshots of the task pages in plain mode', async ({ page }) => {
  test.setTimeout(120_000)
  const dir = join(import.meta.dirname, '..', 'artifacts', 'settings-by-task')
  mkdirSync(dir, { recursive: true })
  await openSettings(page)
  for (const n of PLAIN) {
    await tab(page, n)
    await page.waitForTimeout(600)
    await page.screenshot({ path: join(dir, `${n.toLowerCase().replace(/\W+/g, '-')}.png`) })
  }
})
