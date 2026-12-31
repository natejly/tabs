import type { Locator, Page } from '@playwright/test'
import { call } from '../chatfix'
import { devOn } from '../devMode'
import { deleteBotsItCreates, expect, stubApi, test } from '../fixtures'
import { openSettingsPage, openBotTab } from '../settingsNav'
import { shotPath } from '../shot'
import { openWaiting } from '../waiting'

// What a person could not read, reach or trust on the Bot pages, as numbers: where settings open, how tall a field is, what a row says, what a button is called.
deleteBotsItCreates()
test.describe.configure({ timeout: 120_000 })

const box = (l: Locator) => l.first().evaluate((e) => { const { x, y, width, height, bottom, right } = e.getBoundingClientRect(); return { x, y, width, height, bottom, right } })
const css = (l: Locator, p: string) => l.first().evaluate((e, k) => getComputedStyle(e).getPropertyValue(k), p)
const reload = async (page: Page) => { await page.reload(); await page.locator('.rail').waitFor() }
const shot = (page: Page, name: string, project: string) => page.screenshot({ path: shotPath('design-bots', `${name}-${project}.png`) })
/** The dialog's opening animation (it grows in) is over. */
const grown = (page: Page) => page.locator('.ui-dialog').last().evaluate((e) => Promise.all([e, e.parentElement!].flatMap((x) => x.getAnimations()).map((a) => a.finished)).then(() => undefined))
const settingsOf = async (page: Page, id: string) => {
  await page.locator(`.rail-bot[data-id="${id}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
  await page.getByTestId('bot-settings').waitFor()
  return page.getByTestId('bot-settings')
}

test('Bot settings open at the settings, also while the rest of Details is still loading', async ({ page, env }, info) => {
  const bot = await call(env, 'POST', '/api/agents', { name: 'Landing' })
  for (let i = 0; i < 4; i++) await call(env, 'POST', '/api/routines', { agentId: bot.id, name: `Routine ${i}`, prompt: 'x', trigger: { kind: 'cron', cron: '0 7 * * *' } })
  await reload(page)
  const set = await settingsOf(page, bot.id)
  const fold = page.locator('[data-fold="settings"]'), panel = page.locator('.stage-panel')
  const gap = async () => { const p = await box(panel), f = await box(fold); return Math.round(f.y - p.y) }
  await expect(page.getByText('Routine 3').first()).toBeAttached()
  await expect.poll(async () => { const g = await gap(); return g >= -4 && g < 160 }, { message: 'the settings fold is at the top of the panel' }).toBe(true)
  await page.waitForTimeout(2000)
  expect(await gap(), 'and stays there once everything has loaded').toBeLessThan(160)
  await shot(page, 'landing', info.project.name)
  await expect(set.getByRole('heading', { name: 'Bot settings' }), 'the fold already says it').toHaveCount(0)

  await panel.hover(); await page.mouse.wheel(0, -4000) // the owner's own scroll wins
  await expect.poll(() => panel.evaluate((e) => e.scrollTop)).toBe(0)
  await page.waitForTimeout(500)
  expect(await panel.evaluate((e) => e.scrollTop)).toBe(0)
})

test('Bot settings: fields are one size, lists look like lists, and Delete Bot and Save are only where they mean something', async ({ page, env }, info) => {
  const bot = await call(env, 'POST', '/api/agents', { name: 'Fields' })
  await reload(page)
  const set = await settingsOf(page, bot.id)
  expect((await box(set.locator('input.ed-name'))).height).toBe(32)
  await expect(set.getByRole('button', { name: 'Delete Bot', exact: true })).toBeVisible()
  await openBotTab(set, 'Model')
  const selects = set.locator('.set-row select')
  expect(await selects.count()).toBeGreaterThan(0)
  for (const s of await selects.all()) {
    expect((await box(s)).height).toBe(32)
    expect(await css(s, 'background-image'), 'a list keeps its arrow').not.toBe('none')
    expect(await css(s, 'font-size')).toBe('13px')
  }
  await selects.first().scrollIntoViewIfNeeded()
  await shot(page, 'editor-fields', info.project.name)
  await set.getByRole('tab', { name: 'General', exact: true }).click()

  const del = set.getByRole('button', { name: 'Delete Bot', exact: true }), save = set.locator('.ed-save')
  await expect(del).toBeVisible(); await expect(save).toBeVisible()
  for (const [tab, saves] of [['Permissions', false], ['Model', false], ['Proactivity', true], ['Memory', false], ['Routines', false], ['Computer', false]] as const) {
    await set.getByRole('tab', { name: tab, exact: true }).click()
    await expect(del, tab).toHaveCount(0)
    await expect(save, tab).toHaveCount(saves ? 1 : 0)
  }
  await set.getByRole('tab', { name: 'Routines', exact: true }).click()
  const add = set.getByRole('button', { name: 'Add routine' })
  await expect(add).toBeVisible()
  await shot(page, 'editor-routines', info.project.name)
})

test('New Bot: look-alike check offers the Bot there is; the form has round colors and fades out at the bottom', async ({ page }, info) => {
  await stubApi(page, /^\/api\/botid\/suggest$/, () => ({ json: { name: 'Mail Tidy', role: 'Keeps the inbox tidy', color: '#7a86ff', blade: 'solid', overlap: { agentId: 'x', name: 'Inbox Pilot', role: 'Mail and calendar' } } }))
  await reload(page)
  await page.getByRole('button', { name: 'New Bot', exact: true }).click()
  const dlg = page.getByRole('dialog').first()
  await dlg.locator('textarea').fill('Keep my inbox tidy.')
  await dlg.getByRole('button', { name: 'Continue' }).click()
  const like = page.getByRole('dialog', { name: 'Similar Bot found' })
  await expect(like).toContainText('Inbox Pilot (Mail and calendar) may already do this job.')
  await expect(like.locator('.ui-btn.primary')).toHaveText('Use it instead')
  expect((await box(like.getByRole('button', { name: 'Use it instead' }))).x).toBeGreaterThan((await box(like.getByRole('button', { name: 'Create anyway' }))).x)
  await grown(page)
  await shot(page, 'similar', info.project.name)
  await like.getByRole('button', { name: 'Create anyway' }).click()

  await page.locator('#bot-editor').waitFor(); await grown(page)
  const body = page.locator('.ui-dialog-body'), fade = () => css(body, '--ed-fade')
  await page.locator('#bot-editor details.ed-more').evaluateAll((els) => els.forEach((e) => ((e as HTMLDetailsElement).open = true)))
  const swatch = await box(page.getByRole('radiogroup', { name: 'Accent color' }).getByRole('radio'))
  expect(Math.abs(swatch.width - swatch.height)).toBeLessThan(0.1)
  expect(swatch.width).toBeGreaterThanOrEqual(20)
  await body.evaluate((e) => { e.scrollTop = 0 })
  await expect.poll(fade).toBe('48px')
  expect(await body.evaluate((e) => getComputedStyle(e, '::after').content), 'no painted band over the rows').toBe('none')
  await shot(page, 'new-bot', info.project.name)
  await body.evaluate((e) => { e.scrollTop = e.scrollHeight })
  await expect.poll(fade, { message: 'nothing is faded at the end' }).toBe('0px')
  await page.getByRole('radiogroup', { name: 'Accent color' }).scrollIntoViewIfNeeded()
  await shot(page, 'new-bot-colors', info.project.name)
})

test('New crew: a long job never squeezes the name', async ({ page, env }, info) => {
  for (const [name, instructions] of [['Travel Planner', 'Plan trips and moves. Compare prices.'], ['Ledger', 'Check invoices against the bank feed every Friday and flag anything that does not match, with a short note on why.']]) await call(env, 'POST', '/api/agents', { name, instructions })
  await reload(page)
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('>New crew')
  await page.getByRole('option', { name: /^New crew/ }).first().click()
  const d = page.getByRole('dialog', { name: 'New crew' })
  for (const n of ['Travel Planner', 'Ledger']) {
    const row = d.getByRole('checkbox', { name: new RegExp(n) })
    await row.scrollIntoViewIfNeeded()
    expect(await row.locator('.grow').evaluate((e) => e.scrollWidth - e.clientWidth), `${n} is whole`).toBeLessThanOrEqual(0)
    const r = await box(row), hint = await box(row.locator('.hint'))
    expect(hint.right).toBeLessThanOrEqual(r.right)
  }
  await shot(page, 'new-crew', info.project.name)
})

test('Tags: the field is a normal field and Save is the blue button', async ({ page, env }, info) => {
  const bot = await call(env, 'POST', '/api/agents', { name: 'Tagged' })
  await reload(page)
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
  const dlg = page.getByRole('dialog')
  await expect(async () => { // a new Bot's first thread takes a moment
    await page.keyboard.press('Escape')
    await page.locator('.top-rail').getByTestId('chat-identity').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: /^Tags/ }).click()
    await expect(dlg).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 40_000 })
  await grown(page)
  expect((await box(dlg.getByLabel('Tags'))).height).toBe(32)
  await expect(dlg.locator('.ui-btn.primary')).toHaveText('Save')
  await shot(page, 'tags', info.project.name)
})

test('Waiting for you: the row shows what will run; an ask that was cut can only be opened', async ({ page, env }, info) => {
  const bot = await call(env, 'POST', '/api/agents', { name: 'Ledger' })
  const command = `python reconcile.py --month 2026-11 ${'--also /data/bank/statement-2026-11.csv '.repeat(5).trim()}`
  const ask = (n: number, o: object) => ({ approvalId: `ap${n}`, agentId: bot.id, botId: bot.id, toolName: 'x', surface: 'box_shell', title: 'Run a command', summary: `$ ${command.slice(0, 80)}`, createdAt: Date.now() - n * 60_000, href: `chat/${bot.id}`, inline: true, actionHash: `h${n}`, ...o })
  await stubApi(page, /^\/api\/approvals$/, () => ({ json: [ask(3, { command }), ask(2, { intent: 'Tidy the folder', command: 'x'.repeat(400), detailCut: true }), ask(1, { intent: 'Write notes.md', summary: 'Write notes.md' })] }))
  await reload(page)
  await openWaiting(page)
  const rows = page.locator('.waiting-row')
  await expect(rows).toHaveCount(3); await grown(page)
  const what = rows.nth(0).locator('.waiting-detail')
  await expect(what).toHaveText(command)
  expect(await what.evaluate((e) => [e.scrollHeight - e.clientHeight, e.scrollWidth - e.clientWidth]), 'all of it is on screen beside Approve').toEqual([0, 0])
  await expect(rows.nth(0).getByRole('button', { name: /^Approve/ })).toBeVisible()
  await expect(rows.nth(1).getByRole('button')).toHaveText(['Open'])
  await expect(rows.nth(2).locator('.waiting-detail'), 'not said twice').toHaveCount(0)
  await shot(page, 'waiting', info.project.name)
})

test('Meetings: the way back is at the left edge and named after the page; no hint that points at this very page', async ({ page }, info) => {
  await stubApi(page, /^\/api\/meetings(\/|$)/, ({ path }) => path === '/api/meetings/setup' ? { json: { transcriber: { ready: false, hint: 'Install whisper.cpp in Settings > Voice.' }, providers: [], resolved: 'mic' } } : path === '/api/meetings/prefs' ? { json: { summary: true, liveExpand: false, liveAnswers: false, diarize: false, autoAnswer: false, fastSilenceMs: 700, questionCheck: 'off' } } : path === '/api/meetings' ? { json: [] } : undefined)
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/consentSeen/.test(k)) localStorage.removeItem(k) })
  await reload(page)
  await devOn(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Engines & plugins')
  await page.getByRole('region', { name: 'Built-in features', exact: true }).getByRole('button', { name: /Meetings/ }).first().click()
  const detail = page.locator('.app-detail'), back = detail.locator('.back')
  await expect(detail.getByRole('region', { name: 'Meetings', exact: true })).toBeVisible()
  await expect(back).toHaveText('Engines & plugins')
  const b = await box(back), title = await box(detail.locator('.page-title'))
  expect(b.width).toBeLessThan(200)
  expect(b.x).toBeLessThanOrEqual(title.x)
  await expect(detail.getByRole('button', { name: 'Open Voice' }).first()).toBeVisible() // speech is set up there, and only there
  await shot(page, 'meetings', info.project.name)
  await back.click()
  await expect(page.getByRole('region', { name: 'Built-in features', exact: true })).toBeVisible()
})

test('Meetings: Start says it waits for Got it', async ({ page }, info) => {
  await stubApi(page, /^\/api\/meetings\/setup$/, () => ({ json: { transcriber: { ready: true }, providers: [], resolved: 'mic' } }))
  await reload(page)
  await devOn(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Engines & plugins')
  await page.getByRole('region', { name: 'Built-in features', exact: true }).getByRole('button', { name: /Meetings/ }).first().click()
  await page.getByRole('button', { name: 'Start meeting' }).first().click()
  const dlg = page.getByRole('dialog', { name: 'Start a meeting' })
  await expect(dlg.getByRole('button', { name: 'Start', exact: true })).toBeDisabled()
  await expect(dlg.getByText('Press Got it to start.')).toBeVisible()
  await grown(page)
  await shot(page, 'start-meeting', info.project.name)
  await dlg.getByRole('button', { name: 'Got it' }).click()
  await expect(dlg.getByText('Press Got it to start.')).toHaveCount(0)
  await expect(dlg.getByRole('button', { name: 'Start', exact: true })).toBeEnabled()
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/consentSeen/.test(k)) localStorage.removeItem(k) })
})

test('A skill page is titled like its card', async ({ page }, info) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Connections')
  const sk = page.getByRole('region', { name: 'Skills', exact: true })
  const card = sk.locator('.app-cell, .app-card').first()
  await card.scrollIntoViewIfNeeded()
  const name = (await card.locator('.item-title, strong').first().innerText()).trim()
  await card.click()
  const h = page.locator('.settings-page .page-title').first()
  await expect(h).toHaveText(name)
  await expect(h).not.toHaveText(/^[a-z0-9]+(-[a-z0-9]+)+$/)
  await expect(page.locator('.settings-page .back')).toHaveText('Connections')
  await shot(page, 'skill', info.project.name)
})

test('Routine forms: every field has a name and room around it; the add button is level with its title', async ({ page, env }, info) => {
  const bot = await call(env, 'POST', '/api/agents', { name: 'Fares' })
  await call(env, 'POST', '/api/routines', { agentId: bot.id, name: 'Check fares', prompt: 'Look at the fares.', trigger: { kind: 'cron', cron: '0 7 * * *' } })
  await reload(page)
  await settingsOf(page, bot.id) // opens Details, also in a small window, where the chat would lie over it
  const panel = page.locator('.stage-panel')
  await panel.hover(); await page.mouse.wheel(0, -4000)
  await expect.poll(() => panel.evaluate((e) => e.scrollTop)).toBe(0)
  const add = panel.locator('.add-routine-btn .ui-btn').first(), head = panel.getByRole('heading', { name: /^Routines/ }).first()
  const mid = async (l: Locator) => { const r = await box(l); return r.y + r.height / 2 }
  expect(Math.abs((await mid(add)) - (await mid(head)))).toBeLessThanOrEqual(1)
  await shot(page, 'details-routines', info.project.name)

  const gaps = (form: Locator) => form.evaluate((f) => { const r = [...f.children].map((c) => c.getBoundingClientRect()).filter((b) => b.height); return Math.min(...r.slice(1).map((b, i) => b.top - r[i]!.bottom)) })
  await panel.locator('.routine-item').first().getByRole('button', { name: /^More for/ }).click()
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click()
  const form = panel.locator('.routine-item form')
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Check fares')
  await expect(form.getByLabel('What should the Bot do?')).toHaveValue('Look at the fares.')
  expect(await gaps(form)).toBeGreaterThanOrEqual(12)
  await form.scrollIntoViewIfNeeded()
  await shot(page, 'routine-edit', info.project.name)
  await form.getByRole('button', { name: 'Cancel' }).click()

  await add.click()
  const dlg = page.getByRole('dialog', { name: 'Add routine' })
  await grown(page)
  expect(await gaps(dlg.locator('form'))).toBeGreaterThanOrEqual(12)
  await shot(page, 'add-routine', info.project.name)
})

test('A watch that needs a yes says so in words', async ({ page, env }, info) => {
  const bot = await call(env, 'POST', '/api/agents', { name: 'Watcher' })
  await stubApi(page, /^\/api\/watches$/, () => ({ json: { watches: [{ id: 'w1', name: 'Moving company site', kind: 'command', config: { command: 'curl -s https://example.com/status' }, everyMinutes: 30, createdBy: 'bot', status: 'paused (approval)', lastCheckedAt: null, lastChangeAt: null, lastEvent: null, failures: 0, lastError: null }], limits: { minMinutes: { git: 1, github: 5, url: 5, log: 1, command: 5, schedule: 1 } } } }))
  await reload(page)
  await settingsOf(page, bot.id)
  const w = page.getByTestId('bot-watches')
  await expect(w).toContainText('Waiting for your OK')
  await expect(w).not.toContainText('paused (approval)')
  await expect(w).not.toContainText('no faster than')
  await expect(w.getByRole('button', { name: 'Allow', exact: true })).toBeVisible()
  await w.scrollIntoViewIfNeeded()
  await shot(page, 'watches', info.project.name)
})
