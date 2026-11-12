import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const shots = join(homedir(), 'Desktop/personal-agent/qa-shots/final')

async function setDev(page: Page, on: boolean) {
  await page.evaluate((v) => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(v), on)
  await page.reload()
  await page.locator('.rail').waitFor()
}

async function shot(page: Page, name: string) {
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${test.info().project.name}-${name}.png`) })
}

const auth = (token: string) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' })

test('final QA: settings, sidebar, panel, tools, crew bubbles, voice line, badges', async ({ page, env }) => {
  test.setTimeout(180_000)
  const call = (method: string, path: string, body?: unknown) =>
    fetch(env.url + path, { method, headers: auth(env.token), body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
      if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
      return r.json() as Promise<Record<string, unknown>>
    })

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Notifications')
  await expect(page.getByRole('switch', { name: 'Notifications' })).toBeChecked()
  await openSettingsPage(page, 'Privacy & Approvals')
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click())) // webhooks sit under More
  await expect(page.getByRole('switch', { name: 'Let other apps start routines' })).toBeChecked()
  await openSettingsPage(page, 'Models')
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click())) // Quick checks sit under More
  await expect(page.getByRole('switch', { name: 'Quick checks' })).toBeChecked()
  await openSettingsPage(page, 'Voice')
  await expect(page.locator('.set-row-label', { hasText: 'Dictate in a chat' })).toBeVisible() // 'Hold fn' vs the shortcut hint depends on Input Monitoring
  await openSettingsPage(page, 'General')
  for (const n of ['Autonomy', 'Prompt size', 'Model', 'Coding session view', 'Hands-free']) {
    await expect(page.getByRole('combobox', { name: n, exact: true })).toHaveCount(0)
    await expect(page.getByRole('switch', { name: n, exact: true })).toHaveCount(0)
  }
  await shot(page, 'settings-plain')

  await setDev(page, true)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Autonomy') // the level select moved to its own page
  await expect(page.getByRole('combobox', { name: 'Autonomy level' })).toBeVisible()
  await page.getByRole('tab', { name: 'Context', exact: true }).click() // Prompt size became the Context preset
  await expect(page.getByRole('radiogroup', { name: 'Context preset' })).toBeVisible()
  await openSettingsPage(page, 'Voice engines')
  await expect(page.getByLabel('Dictation')).toBeVisible()
  await expect(page.getByLabel(/Push-to-talk shortcut/)).toBeVisible()
  await shot(page, 'settings-dev')

  await openSettingsPage(page, 'Apps')
  await page.getByRole('button', { name: /^Meetings/ }).click()
  const trans = page.getByLabel('Transcription')
  await expect(trans).toBeVisible()
  await expect(trans.locator('option')).toHaveCount(2)
  await shot(page, 'transcription')

  await setDev(page, false)
  await page.locator('.rail-bot').first().click()
  const box = page.locator('.composer textarea')
  await box.fill('/')
  const pop = page.locator('.slash-pop')
  await expect(pop).toBeVisible()
  expect(await pop.locator('li[role=option]').count()).toBeGreaterThan(3)
  expect((await pop.boundingBox())!.height).toBeGreaterThan(60)
  await shot(page, 'slash-popup')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'New bot', exact: true }).click()
  const dlg = page.getByRole('dialog')
  await dlg.locator('textarea').fill('Keep my inbox tidy and manage my calendar')
  await dlg.getByRole('button', { name: 'Continue' }).click()
  const tools = dlg.getByRole('group', { name: 'Tools' })
  await expect(tools.getByRole('checkbox', { name: 'Gmail and Calendar' })).toBeChecked()
  await expect(tools.getByRole('checkbox', { name: 'Web search' })).toHaveCount(0) // folded into Core, always on (2ec5f773)
  await expect(tools.getByRole('checkbox', { name: 'Code' })).toBeChecked() // Default on for new Bots (66541bd4)
  await expect(tools.getByRole('checkbox', { name: 'Messages' })).not.toBeChecked() // outside-account tools stay keyword-driven
  await shot(page, 'newbot-tools')
  await page.keyboard.press('Escape')

  await page.locator('.rail-bot[aria-label="Bot 01"]').click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+i' : 'Control+i')
  const pane = page.locator('.right-pane')
  await expect(pane).toBeVisible()
  const close = pane.getByRole('button', { name: 'Hide details' })
  const before = await close.boundingBox()
  await pane.locator('.right-pane-in').evaluate((e) => { e.scrollTop = e.scrollHeight })
  const after = await close.boundingBox()
  const pb = await pane.boundingBox()
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(2)
  expect(pb!.x + pb!.width - (after!.x + after!.width)).toBeLessThan(32)
  await shot(page, 'cmd-i')

  await page.keyboard.press('ControlOrMeta+Shift+t') // the Screen view is Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await pane.getByRole('tab', { name: 'Computer' }).click()
  await pane.getByRole('button', { name: 'Screen', exact: true }).click()
  // A shared React key used to leak another Screen card on each poll. Hold the count.
  await page.waitForTimeout(6000)
  await expect(page.locator('.screen-card')).toHaveCount(1)
  await expect(page.locator('.screen-slot')).toHaveCount(1)
  await shot(page, 'computer')
  await close.click()

  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '260'))
  await page.reload()
  await page.locator('.rail.wide').waitFor()
  const rail = await page.locator('.rail').boundingBox()
  const inbox = await page.locator('.rail-inbox').boundingBox()
  const row = await page.locator('.rail-rows .rail-row').first().boundingBox()
  expect(inbox!.x - rail!.x).toBeCloseTo(row!.x - rail!.x, 0)
  await expect(page.locator('.rail-sec-head', { hasText: 'Crews' })).toBeVisible()
  await expect(page.locator('.rail-row-crew').first()).toBeVisible()
  await expect(page.locator('.rail-row', { has: page.locator('b', { hasText: /^Bot 06$/ }) })).toHaveCount(0) // by title: a crew row's preview line can name Bot 06 once an earlier spec has posted in the crew
  await shot(page, 'sidebar-crews')

  await page.getByRole('button', { name: 'Inbox', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Inbox' })).toBeVisible()
  await shot(page, 'inbox')

  await page.locator('.rail-row-crew').first().click()
  await page.locator('.composer textarea').fill('hello crew')
  await page.locator('.composer textarea').press('Enter')
  await expect(page.locator('.sender-run.first .sender-name').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.sender-run.last .sender-avatar > *').first()).toBeVisible()
  await expect(page.locator('.typing-row')).toHaveCount(0, { timeout: 30_000 })
  await shot(page, 'crew-bubbles')

  await page.locator('.rail-row', { hasText: 'Bot 02' }).click()
  await page.locator('.composer textarea').fill('hello dm')
  await page.locator('.composer textarea').press('Enter')
  await expect.poll(() => page.locator('.transcript').innerText().then((t) => t.split('hello dm').length - 1), { timeout: 20_000 }).toBeGreaterThanOrEqual(2)
  await expect(page.locator('.sender-run')).toHaveCount(0)
  await shot(page, 'dm')

  const agents = await (await fetch(`${env.url}/api/agents`, { headers: auth(env.token) })).json() as { id: string; name: string }[]
  const voiceBot = agents.find((a) => a.name === 'Bot 13')!
  const turn = fetch(`${env.url}/api/voice/turn`, { method: 'POST', headers: auth(env.token), body: JSON.stringify({ agentId: voiceBot.id, text: 'open Cursor CLI in the terminal and say hi' }) })
  await page.locator('.rail-row', { hasText: 'Bot 13' }).click()
  const line = page.locator('.sysline', { hasText: 'Task from voice:' })
  await expect(line).toContainText('Task from voice: open Cursor CLI in the terminal and say hi', { timeout: 30_000 })
  await expect(line).not.toContainText('Linux')
  await shot(page, 'voice-handoff')
  await turn

  await call('PATCH', `/api/agents/${agents.find((a) => a.name === 'Bot 12')!.id}`, { markedUnread: true })
  await page.reload()
  await page.locator('.rail.wide').waitFor()
  const dot = page.locator('.rail-row', { hasText: 'Bot 12' }).locator('.unread-dot')
  await dot.scrollIntoViewIfNeeded()
  await expect(dot).toBeVisible()
  expect(await dot.evaluate((e) => {
    const probe = document.createElement('i')
    probe.style.background = 'var(--accent)'
    document.body.appendChild(probe)
    const want = getComputedStyle(probe).backgroundColor
    probe.remove()
    return getComputedStyle(e).backgroundColor === want
  })).toBe(true)
  await shot(page, 'unread-badge')
})
