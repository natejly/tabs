import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

const PLAIN = ['General', 'Models & accounts', 'Bots', 'Voice & shortcuts', 'Memory & files', 'Connections', 'Approvals & privacy', 'Usage']
const DEV = ['Agent tuning', 'Engines & plugins', 'Computers', 'Server', 'Logs']

const openSettings = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true }).click()
const tab = (page: Page, name: string) => page.locator('.set-nav').getByRole('tab', { name, exact: true }).click()
/** Open the page's collapsed "More" group. */
const more = async (page: Page) => {
  await page.locator('.settings-page .more-toggle').first().click()
  return page.getByRole('region', { name: 'More', exact: true })
}
const setDev = async (page: Page, on: boolean) => {
  await page.evaluate((v) => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(v), on)
  await page.reload()
  await page.locator('.rail').waitFor()
}
const palette = async (page: Page, q: string) => {
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill(q)
}
const halted = async (env: { url: string; token: string }) =>
  ((await (await fetch(`${env.url}/api/settings`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { halted?: boolean }).halted === true

test('eight plain tabs, Dev adds its group of five, and every old page id still opens its new home', async ({ page, env }) => {
  await openSettings(page)
  const names = () => page.locator('.set-nav [role=tab]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  expect(await names()).toEqual(PLAIN)
  await setDev(page, true)
  await openSettings(page)
  expect(await names()).toEqual([...PLAIN, ...DEV])
  // Dev mode adds detail: Logs holds the loop log and Raw health with its 24 h counters (no link hop any more).
  await tab(page, 'Logs')
  await expect(page.getByRole('region', { name: 'Raw health' })).toBeVisible()
  await expect(page.getByText('Crashes (24 h)')).toBeVisible()
  // Old deep links resolve through the aliases.
  const nav = (target: string) => env.app.evaluate(({ BrowserWindow }, t) => {
    BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.webContents.send('desktop:navigate', t)
  }, target)
  for (const [old, now] of [['system', 'Server'], ['rawhealth', 'Logs'], ['limits', 'Agent tuning'], ['models', 'Models & accounts'], ['providers', 'Models & accounts'], ['usage', 'Usage'], ['routines', 'Bots'], ['apps', 'Connections'], ['devices', 'Connections'], ['voice', 'Voice & shortcuts'], ['autonomy', 'Approvals & privacy'], ['activity', 'Approvals & privacy'], ['appearance', 'General'], ['notifications', 'Connections'], ['memory', 'Memory & files']]) {
    await nav(`settings:${old}`)
    await expect(page.locator('.set-nav').getByRole('tab', { name: now, exact: true }), old).toHaveAttribute('aria-selected', 'true')
  }
  await setDev(page, false)
})

test('General holds timezone, appearance, setup and Dev mode (voice has its own page); resume, phone alerts and check-ins live elsewhere', async ({ page }) => {
  await openSettings(page)
  await tab(page, 'General')
  await expect(page.getByRole('combobox', { name: 'Timezone' })).toBeVisible()
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible() // Appearance is the Look and feel card here
  await expect(page.getByRole('combobox', { name: 'Unfinished work' })).toHaveCount(0) // on Bots
  await expect(page.getByRole('switch', { name: 'Dev mode' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Set up again' })).toBeVisible()
  await expect(page.getByText('Bot computers', { exact: true })).toBeVisible() // the setup checklist
  await expect(page.getByRole('region', { name: 'Voice', exact: true })).toHaveCount(0)
  for (const n of ['Notifications', 'Check-ins', 'Quick checks', 'Save long replies as files', 'Let other apps start routines', 'Commands on this Mac']) {
    await expect(page.locator('.settings-page').getByLabel(n, { exact: true }), n).toHaveCount(0) // not the Notifications nav tab
  }
  await expect(page.getByRole('button', { name: 'Stop all' })).toHaveCount(0)
  await expect(page.locator('section[aria-label="Logins"]')).toHaveCount(0) // Approvals & privacy now
})

test('Connections holds one Phone alerts card; Bots holds the meeting cards and check-ins; Run now is Dev mode', async ({ page }) => {
  await openSettings(page)
  await tab(page, 'Connections')
  const card = page.getByRole('region', { name: 'Phone alerts', exact: true })
  await expect(card.getByRole('switch', { name: 'Notifications' })).toBeVisible()
  await expect(card.getByText('Install ntfy on your phone')).toBeVisible()
  await tab(page, 'Bots')
  await expect(page.getByLabel('Morning note')).toHaveCount(0) // folded into the morning briefing
  await expect(page.getByRole('region', { name: 'Before meetings', exact: true })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Send a card before meetings' })).toBeVisible() // the card has its rows, not just a heading
  await expect(page.getByRole('combobox', { name: 'Lead time' })).toHaveCount(0) // meeting rows show once the card is on
  await expect(page.getByRole('switch', { name: 'Check-ins' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Run now' })).toHaveCount(0)
  await setDev(page, true)
  await openSettings(page)
  await tab(page, 'Bots')
  await expect(page.getByRole('button', { name: 'Run now' })).toBeVisible()
  await setDev(page, false)
})

test('Bots: Routines; schedules are set in each Bot editor, not in a table', async ({ page, env }) => {
  await openSettings(page)
  await tab(page, 'Bots')
  await expect(page.getByText('To give a Bot its own model, open the Bot and choose a model there. Schedules and check-ins are set in the Bot too.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Edit .*schedule$/ })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Bot models', exact: true }).locator('table')).toHaveCount(0)

  // A routine that Stop all paused says so on its row.
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const made = await fetch(`${env.url}/api/routines`, { method: 'POST', headers, body: JSON.stringify({ agentId: env.throwaway, name: 'Paused by halt check', prompt: 'hello', trigger: { kind: 'cron', cron: '0 9 * * *' } }) })
  expect(made.ok, await made.clone().text()).toBe(true)
  await fetch(`${env.url}/api/stop-all`, { method: 'POST', headers })
  await page.reload()
  await page.locator('.rail').waitFor()
  await openSettings(page)
  await tab(page, 'Bots')
  await expect(page.locator('li', { hasText: 'Paused by halt check' }).getByText('Paused by Stop all')).toBeVisible()
  await fetch(`${env.url}/api/resume`, { method: 'POST', headers, body: JSON.stringify({ resumeHaltPaused: true }) })
})

test('Voice holds voice, dictation, instant commands; the notch is on General; voice engines are Dev only', async ({ page }) => {
  await openSettings(page)
  await tab(page, 'Voice & shortcuts')
  const voice = page.getByRole('region', { name: 'Voice', exact: true })
  await expect(voice).toBeVisible()
  await expect(page.getByRole('region', { name: 'Dictate anywhere', exact: true }).getByRole('switch', { name: 'Dictate anywhere' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Instant commands', exact: true }).getByRole('switch', { name: 'Instant commands' })).toBeVisible()
  await expect(page.getByLabel('Dictation')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Voice engines', exact: true })).toHaveCount(0)
  await tab(page, 'General') // the menu bar pill (notch) sits with Appearance
  await expect(page.getByRole('region', { name: 'Menu bar pill', exact: true })).toBeVisible()
  await setDev(page, true)
  await openSettings(page)
  await tab(page, 'Engines & plugins') // Voice engines is a section of the Dev engines page
  await expect(page.getByRole('region', { name: 'Voice engines', exact: true })).toBeVisible()
  await setDev(page, false)
})

test('Models, Bots and Usage: providers then models, a per-Bot list that opens the Bot editor, spending caps; power rows under More', async ({ page, env }) => {
  await openSettings(page)
  await tab(page, 'Models & accounts')
  const heads = await page.locator('.settings-page h2.sec-title').allTextContents()
  const at = (h: string) => heads.findIndex((x) => x.startsWith(h))
  expect(['Connect', 'Models', 'More'].map(at).every((i, k, a) => i >= 0 && (k === 0 || i > a[k - 1]!)), heads.join(' | ')).toBe(true)
  await expect(page.getByRole('combobox', { name: 'Bot 01 model' })).toHaveCount(0) // per-Bot models are on Bots
  const pick = await page.getByRole('combobox', { name: 'Main model', exact: true }).boundingBox()
  const card = await page.getByRole('region', { name: 'Models', exact: true }).boundingBox()
  expect(pick!.x + pick!.width, 'Main model picker stays inside its card').toBeLessThanOrEqual(card!.x + card!.width)
  await tab(page, 'Bots')
  await expect(page.getByText('These Bots use their own model')).toHaveCount(0)
  await expect(page.getByText('Every Bot uses the main model.')).toBeVisible() // only Bots with their own model are listed
  await tab(page, 'Models & accounts')
  await expect(page.getByLabel('Models on this Mac')).toHaveCount(0) // stays Dev
  // Power settings sit under a collapsed More.
  await expect(page.getByRole('heading', { name: 'Daily limits' })).toHaveCount(0) // caps are on Usage
  for (const n of ['Backup model', 'Thinking effort']) await expect(page.getByLabel(n, { exact: true })).toHaveCount(0)
  const m = await more(page)
  await expect(m.getByLabel('Backup model', { exact: true })).toBeVisible()
  await expect(m.getByLabel('Thinking effort')).toBeVisible()
  // A Bot with its own model is listed on Bots with an Edit button; choosing "Use default" in its editor drops the row.
  const opts = await page.getByRole('combobox', { name: 'Main model', exact: true }).locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))
  const own = opts.find((v) => v)!
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bot = ((await (await fetch(`${env.url}/api/agents`, { headers: h })).json()) as { id: string; name: string }[]).find((x) => x.name === 'Bot 01')!
  await fetch(`${env.url}/api/agents/${bot.id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ model: own }) })
  await page.reload(); await page.locator('.rail').waitFor(); await openSettings(page); await tab(page, 'Bots')
  const list = page.getByRole('region', { name: 'Bot models', exact: true })
  await expect(list.getByRole('button', { name: 'Edit Bot 01', exact: true })).toBeVisible()
  await expect(page.getByText('Every Bot uses the main model.')).toHaveCount(0)
  await list.getByRole('button', { name: 'Edit Bot 01', exact: true }).click()
  const editor = page.getByRole('dialog')
  await editor.getByText('More', { exact: true }).click()
  await editor.getByRole('combobox', { name: 'Model', exact: true }).selectOption('')
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(list.getByRole('button', { name: 'Edit Bot 01', exact: true })).toHaveCount(0)
  await expect(page.getByText('Every Bot uses the main model.')).toBeVisible()
})

test('Setup checklist: Phone access reports and links to Connections; settings:system opens Server in Dev mode', async ({ page, env }) => {
  await openSettings(page)
  await tab(page, 'General')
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
  await tab(page, 'General')
  await expect(setup.locator('.field', { hasText: 'Bot computer setup' }).locator('.dot.bad')).toHaveCount(0)
  await setDev(page, true)
  await env.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.webContents.send('desktop:navigate', 'settings:system')
  })
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Server', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText('Current server')).toBeVisible()
  await setDev(page, false)
})

test('Approvals & privacy: Stop all, Commands on this Mac, Always asks, Your rules; Bots that never ask sit with the rules, other-app starts under Bots > More', async ({ page, env }) => {
  await openSettings(page)
  await tab(page, 'Approvals & privacy')
  const heads = await page.locator('.settings-page h2.sec-title').allTextContents()
  const at = (h: string) => heads.findIndex((x) => x.startsWith(h))
  expect(['Autonomy', 'Always asks', 'Fine-tune by area', 'Your rules', 'More'].map(at).every((i, k, a) => i >= 0 && (k === 0 || i > a[k - 1]!)), heads.join(' | ')).toBe(true)
  await expect(page.locator('.settings-page .page-actions').getByRole('button', { name: 'Stop all' })).toBeVisible() // the page header
  const fine = page.getByRole('region', { name: 'Fine-tune by area', exact: true })
  await expect(fine.getByRole('combobox', { name: 'Commands on this Mac' })).toBeVisible()
  // Commands on this Mac keeps its confirm flow: Always allow stays disabled until "I understand".
  await fine.getByRole('combobox', { name: 'Commands on this Mac' }).selectOption('always')
  await expect(page.getByRole('button', { name: 'Always allow' })).toBeDisabled()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('switch', { name: 'Let other apps start routines' })).toHaveCount(0)
  const rules = page.getByRole('region', { name: 'Your rules', exact: true })
  await expect(rules.getByText('Never asks')).toBeVisible()
  await expect(rules.getByText('None.')).toBeVisible()
  await expect(rules.getByRole('button', { name: /Turn on/ })).toHaveCount(0)
  // The other-app switch moved to the Bots page's More group.
  await tab(page, 'Bots')
  await expect(page.getByRole('switch', { name: 'Let other apps start routines' })).toHaveCount(0)
  await expect(await more(page).then((m) => m.getByRole('switch', { name: 'Let other apps start routines' }))).toBeVisible()
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const r = await fetch(`${env.url}/api/agents/${env.throwaway}`, { method: 'PATCH', headers, body: JSON.stringify({ skipPermissions: true }) })
  expect(r.ok, await r.clone().text()).toBe(true)
  await page.reload()
  await page.locator('.rail').waitFor()
  await openSettings(page)
  await tab(page, 'Approvals & privacy')
  const rules2 = page.getByRole('region', { name: 'Your rules', exact: true })
  await expect(rules2.getByText('Throwaway', { exact: true })).toBeVisible()
  // Turning it off happens in the Bot editor (Edit).
  await rules2.getByRole('button', { name: 'Edit Throwaway', exact: true }).click()
  await page.getByRole('dialog').getByText('More', { exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Turn off', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(rules2.getByText('None.')).toBeVisible()
  const agents = (await (await fetch(`${env.url}/api/agents`, { headers })).json()) as { id: string; skipPermissions?: boolean }[]
  expect(agents.find((a) => a.id === env.throwaway)?.skipPermissions).toBeFalsy()
})

test('plain mode shows your own controls: appearance extras under More, by-Bot usage, helper text', async ({ page }) => {
  await openSettings(page)
  await tab(page, 'General')
  for (const n of ['Corner radius', 'Chat width', 'Message bubbles']) await expect(page.getByLabel(n, { exact: true })).toHaveCount(0)
  const m = await more(page)
  for (const n of ['Corner radius', 'Chat width', 'Message bubbles']) await expect(m.getByLabel(n, { exact: true })).toBeVisible()
  await tab(page, 'Models & accounts')
  await expect(page.getByText('The model your Bots use to chat and do their work, unless a Bot has its own.')).toBeVisible()
  await tab(page, 'Usage')
  await expect(page.getByRole('columnheader', { name: 'Bot' }).first()).toBeVisible()
})

test('palette: Memory lands on the lists, Voice lands on Voice, Stop all and Resume work', async ({ page, env }) => {
  await palette(page, 'memory')
  await page.getByRole('option', { name: /^Memory\b/ }).first().click() // the ⌘N box row's name carries its shortcut or verb hint
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Memory & files', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.settings-page').getByLabel('Bot', { exact: true })).toBeVisible()
  // Dev adds the search-model status, after the Bot select.
  await setDev(page, true)
  await openSettings(page)
  await tab(page, 'Memory & files')
  const order = await page.locator('.settings-page').evaluate((root) => {
    const sel = root.querySelector('select')!
    const status = [...root.querySelectorAll('.hint, .field, .set-row')].find((e) => /search model|Search model/.test(e.textContent ?? ''))
    return status ? Boolean(sel.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING) : true
  })
  expect(order).toBe(true)
  await setDev(page, false)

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
  await expect(page.getByRole('group', { name: 'Model and permissions' }).getByRole('button', { name: /^Model: / })).toBeVisible()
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
