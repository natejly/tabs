import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { devOn } from '../devMode'
import { openSettingsPage } from '../settingsNav'

// Shell and Settings friction pass (friction/ui-pass-2026-11-22-shell-settings.md): New Bot button, ⌘I and ⌘K, Safety control at 1600px, Dev mode off hides jargon.
const MOD = 'ControlOrMeta'

test('New Bot from the palette opens the New Bot dialog with Name focused', async ({ page }) => {
  await page.keyboard.press(`${MOD}+k`); await page.locator('.palette input').fill('New bot'); await page.locator('.palette').getByRole('option', { name: /New bot/i }).first().click()
  await expect(page.getByRole('dialog', { name: /New Bot/ })).toBeVisible()
  await page.getByRole('button', { name: /Skip, I'll fill it in/ }).click()
  const name = page.getByLabel('Name', { exact: true })
  await expect(name).toBeFocused()
  const create = page.getByRole('button', { name: 'Create' })
  await expect(create).toBeDisabled()
  await expect(page.getByText('Give the Bot a name to create it.')).toBeVisible() // why it is disabled
  await name.fill('Scout')
  await expect(create).toBeEnabled()
  await page.getByRole('tab', { name: 'Proactivity' }).click()
  await expect(page.getByText('Lets the Bot check in on its own')).toBeVisible()
})

test('⌘I on a Bot with nothing open shows a New tab and ⌘K opens the Open box', async ({ page }) => {
  await page.locator('.rail [data-id]').first().click()
  await page.locator('.cs-chat').click({ position: { x: 5, y: 300 } })
  await page.keyboard.press(`${MOD}+i`)
  await expect(page.getByTestId('newtab')).toBeVisible() // a blank New tab, not Details and not an empty Stage
  await expect(page.getByText(/Nothing open/)).toHaveCount(0)
  await page.keyboard.press(`${MOD}+u`)
  await expect(page.locator('aside.stage')).toHaveClass(/off/) // ⌘U hides
  await page.keyboard.press(`${MOD}+k`)
  await expect(page.locator('.palette input')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press(`${MOD}+k`)
  await expect(page.locator('.palette input')).toBeVisible()
  await page.keyboard.press('Escape')
})

test('Safety: the autonomy control sits inside its row and uses the composer words', async ({ page }) => {
  await openSettingsPage(page, 'safety')
  const seg = page.getByRole('radiogroup', { name: 'Autonomy level' })
  await expect(seg).toBeVisible()
  await expect(seg.getByRole('radio')).toHaveText(['Ask first', 'Auto (review, then act)', 'Act on its own'])
  const box = (await seg.boundingBox())!
  const row = (await page.locator('[data-setting="autonomy.level"]').boundingBox())!
  expect(box.x + box.width, 'control right edge inside the row').toBeLessThanOrEqual(row.x + row.width + 1)
  expect(box.x, 'control left edge inside the row').toBeGreaterThanOrEqual(row.x - 1)
  await expect(seg.getByRole('radio', { name: 'Act on its own' })).toBeVisible()
})

test('Dev mode off hides env names, the audit table, webhook and tailnet wording, and raw skill text', async ({ page }) => {
  const text = async (id: string) => { await openSettingsPage(page, id); await page.waitForTimeout(400); return page.locator('.settings-page').innerText() }
  expect(await text('models')).not.toMatch(/CLAUDE_CONFIG_DIR|CODEX_HOME|Engine accounts|CLI's own/)
  expect(await text('safety')).not.toMatch(/Browser relay|Access log/)
  await expect(page.getByRole('heading', { name: 'Activity' })).toHaveCount(0)
  expect(await text('advanced')).not.toMatch(/webhook|tailnet/i)
  expect(await text('connections')).not.toMatch(/boathouse-guide|how-boathouse-works|Load it when/)
  expect(await text('general')).not.toMatch(/Not built yet|default browser/)
  await devOn(page) // Dev mode on brings the detail back
  expect(await text('safety')).toMatch(/Activity/)
})

test('cheat sheet: one vocabulary, glyphs, duplicate chords noted, no Normal', async ({ page }) => {
  await page.locator('.cs-chat').click({ position: { x: 5, y: 300 } })
  await page.keyboard.press('?')
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(sheet).toBeVisible()
  const t = await sheet.innerText()
  expect(t).not.toMatch(/\bMod\b|Normal|\(Mac\)/)
  expect(t).toMatch(/Cycle Ask first, Auto and Act on its own/)
  await expect(sheet.locator('.cheat-row', { hasText: 'Open anything' }).locator('kbd')).toHaveCount(1) // ⌘K only: ⌘N is no longer a second chord for it (#1231)
})

// Chat-browser friction #4, #5, #9: a Bot's background page, the Stage and the top rail.
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Bot Fixture</title><body style="font:20px sans-serif"><h1>Bot page</h1>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('a Bot page in the background: ⌘I shows it and the chip clears the panel icons', async ({ page, env, size }) => {
  test.setTimeout(180_000)
  const before = readFileSync(env.fakeScript, 'utf8')
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); return r.json().catch(() => null) as Promise<any> }
  try {
    const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
    await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
    const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
    await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
    writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'sf-open': { match: 'sf open the page', steps: [{ tool: 'boathouse_browser', input: { action: 'tab_new', url: `http://127.0.0.1:${port}/` } }] } }))
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator(`.rail [data-id="${id}"]`).first().click()
    await page.locator('.cs-chat').waitFor()
    await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'sf open the page' })
    const t0 = Date.now()
    while (!(((await call('GET', `/api/agents/${id}/transcript`)).entries ?? []) as { body: { kind: string; name?: string } }[]).some((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser') && Date.now() - t0 < 60_000) {
      for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
      await page.waitForTimeout(400)
    }
    await page.waitForTimeout(1500) // Chat only shows no tab count: give the page a moment to open
    if ((await page.locator('.chat-stage').getAttribute('data-stage')) === 'on') await page.keyboard.press('ControlOrMeta+u') // start with the Stage hidden
    await page.locator('.cs-chat').click({ position: { x: 5, y: 300 } })
    await page.keyboard.press('ControlOrMeta+i')
    await expect(page.getByText(/Nothing open/)).toHaveCount(0) // the page, not an empty Stage
    await expect(page.locator('.top-rail .bs-tab.on')).toContainText('Bot Fixture')
    // The chip and the panel icons never overlap, nor does the chip run into the tabs.
    const chip = (await page.getByTestId('pages-chip').boundingBox())!, pin = (await page.locator('.top-rail .bs-tab.on').boundingBox())!
    const overlap = chip.x < pin.x + pin.width && chip.x + chip.width > pin.x && chip.y < pin.y + pin.height && chip.y + chip.height > pin.y
    expect(overlap, `chip ${JSON.stringify(chip)} vs the front tab ${JSON.stringify(pin)} at ${size.width}px`).toBe(false)
  } finally { writeFileSync(env.fakeScript, before) }
})

test('⌘W closes a lone New tab', async ({ page }) => {
  await page.locator('.rail [data-id]').first().click()
  await page.locator('.cs-chat').click({ position: { x: 5, y: 300 } })
  await page.keyboard.press('ControlOrMeta+t')
  await expect(page.locator('.top-rail .bs-tab[data-kind="newtab"]')).toHaveCount(1)
  await page.keyboard.press('ControlOrMeta+w')
  await expect(page.locator('.top-rail .bs-tab')).toHaveCount(0)
})
