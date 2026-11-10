import { shotPath } from './shot'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page, TestInfo } from '@playwright/test'
import { GOLDEN } from '../../../scripts/genui-bench/golden'
import { boxOf, deleteBotsItCreates, expect, test } from './fixtures'

/**
 * First-time-user journeys. Each step saves a screenshot to shotPath(<journey>)/<NN-step>-<size>-<theme>.png
 * (untracked test-results/screenshots; UPDATE_SCREENSHOTS=1 writes e2e/artifacts) so the flow can be reviewed by eye; the assertions are the stable part.
 * The scripted model (BOATHOUSE_FAKE_SCRIPT) answers only the prompts added by `script()` below; everything else echoes.
 */
const ART = shotPath()

function shooter(page: Page, journey: string, info: TestInfo) {
  const dir = join(ART, journey)
  mkdirSync(dir, { recursive: true })
  let n = 0
  return async (step: string) => {
    // let dialog/popover fades finish so the picture shows the settled UI
    // Capped at 1.5s: an inactive/occluded window (BOATHOUSE_NO_FOCUS) does not advance animations or frames, which used to hang the whole serial group.
    await page.evaluate(() => Promise.race([new Promise((r) => setTimeout(r, 1500)), Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {})))]))
    await page.evaluate(() => new Promise((r) => { setTimeout(r, 500); requestAnimationFrame(() => requestAnimationFrame(r)) }))
    await page.screenshot({ path: join(dir, `${String(++n).padStart(2, '0')}-${step}-${info.project.name}.png`) })
  }
}

type Entry = { match: string; tool: string; input: Record<string, unknown> }
/** Adds scripted replies to the fake model for one test (it re-reads the file on every call); the returned fn restores the file. */
function script(file: string, extra: Record<string, Entry>) {
  const before = readFileSync(file, 'utf8')
  writeFileSync(file, JSON.stringify({ ...extra, ...JSON.parse(before) }, null, 2))
  return () => writeFileSync(file, before)
}

const sh = (page: Page) => page.locator('.rail')
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator('.composer textarea')).toBeVisible()
}

test.describe.configure({ mode: 'serial' })
deleteBotsItCreates()
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) return
  mkdirSync(join(ART, 'failures'), { recursive: true })
  await page.screenshot({ path: join(ART, 'failures', `${info.title.replace(/\W+/g, '-').slice(0, 40)}-${info.project.name}.png`) }).catch(() => {})
})

test('journey 1: new bot, intro interview, saved profile', async ({ page, env }, info) => {
  const shot = shooter(page, 'new-bot', info)
  const restore = script(env.fakeScript, {
    intro: { match: 'begin the setup conversation', tool: 'ask_owner', input: { title: 'Which tools may I use?', multi: true, options: [{ id: 'gmail', label: 'Gmail' }, { id: 'cal', label: 'Calendar' }, { id: 'files', label: 'Files' }] } },
    profile: { match: '[answered "which tools may i use?"]', tool: 'propose_bot_profile', input: { role: 'Inbox helper', tasks: 'Keep the inbox tidy', scope: 'Gmail and Calendar, ask before sending', checkInMinutes: 0 } },
  })
  try {
    await shot('start')
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('option', { name: 'New bot', exact: true }).click()
    const dlg = page.getByRole('dialog')
    await expect(dlg).toBeVisible()
    await expect(dlg.locator('textarea')).toBeFocused() // autofocus lands in the description
    await shot('describe')
    await dlg.locator('textarea').fill('Keep my inbox tidy and draft replies')
    await dlg.getByRole('button', { name: 'Continue' }).click()
    await expect(dlg.getByLabel('Name')).toBeVisible()
    await shot('form')
    await dlg.getByLabel('Name').fill('Inbox Pilot')
    await dlg.getByRole('button', { name: 'Create' }).click()
    await expect(dlg).toHaveCount(0)
    await expect(page.getByPlaceholder('Message Inbox Pilot…')).toBeVisible() // a Bot's own chat has no title bar (134fee82); the composer names it
    const card = page.locator('.transcript').getByText('Which tools may I use?')
    await expect(card).toBeVisible({ timeout: 20_000 })
    await shot('intro-question')
    await page.locator('.transcript').getByRole('checkbox', { name: 'Gmail' }).check()
    await page.locator('.transcript').getByRole('checkbox', { name: 'Calendar' }).check()
    await page.locator('.transcript').getByRole('button', { name: 'Send', exact: true }).first().click()
    await expect(page.locator('.transcript').getByRole('textbox', { name: 'Role' })).toHaveValue('Inbox helper', { timeout: 20_000 })
    await shot('profile-card')
    await page.locator('.transcript').getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.locator('.transcript').getByText('Saved to profile')).toBeVisible()
    await shot('saved')
  } finally { restore() }
})

const send = async (page: Page, text: string) => {
  const box = page.locator('.composer textarea')
  await box.fill(text)
  await box.press('Enter')
}
/** The fake model echoes the owner's text (after a context prefix), so the text shows up twice once the turn is done. */
const echoed = async (page: Page, text: string) => {
  await expect.poll(() => page.locator('.transcript').innerText().then((t) => t.split(text).length - 1), { timeout: 20_000 }).toBeGreaterThanOrEqual(2)
  await expect(page.getByRole('button', { name: 'Send to the running turn' })).toHaveCount(0)
}

/** Drag the sidebar's right edge by dx px. */
const dragRail = async (page: Page, dx: number) => {
  const b = await boxOf(page.getByRole('separator', { name: 'Resize sidebar' }))
  const x = b.x + b.width / 2, y = b.y + b.height / 2
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y); await page.mouse.move(x + dx, y); await page.mouse.up()
}

test('journey 2: sidebar collapsed and expanded, search, new bot', async ({ page }, info) => {
  const shot = shooter(page, 'sidebar', info)
  await openBot(page, 'Bot 01')
  await send(page, 'hello from the sidebar test')
  await echoed(page, 'hello from the sidebar test')
  await shot('collapsed')
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await expect(page.locator('.palette input')).toBeFocused()
  await shot('search-collapsed')
  await page.keyboard.press('Escape')
  await expect(page.locator('.palette')).toHaveCount(0)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'New bot', exact: true }).click()
  await expect(page.getByRole('dialog').locator('textarea')).toBeFocused()
  await shot('newbot-collapsed')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // Inbox, pinned, bots, then Files, More, Settings. New crew and New bot live in More.
  const nav = () => sh(page).locator('.rail-nav')
  await expect(nav().getByRole('button', { name: 'Files', exact: true })).toBeVisible()
  await expect(nav().getByRole('button', { name: 'More', exact: true })).toBeVisible()
  await expect(nav().getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  const railOrder = await sh(page).locator('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  const at = (name: string) => railOrder.indexOf(name)
  expect(at('Inbox')).toBeGreaterThanOrEqual(0)
  expect(at('Files')).toBeGreaterThan(at('Inbox'))
  expect(at('More')).toBeGreaterThan(at('Files'))
  expect(at('Settings')).toBeGreaterThan(at('More'))
  await expect(sh(page).getByRole('button', { name: 'Apps', exact: true })).toHaveCount(0)
  await expect(sh(page).getByRole('button', { name: 'New crew', exact: true })).toHaveCount(0)
  await expect(sh(page).getByRole('button', { name: 'Library', exact: true })).toHaveCount(0)
  await dragRail(page, 264 - 72)
  await expect(sh(page)).toHaveClass(/wide/)
  await expect(nav().getByRole('button', { name: 'Files', exact: true })).toBeVisible()
  await expect(sh(page).getByRole('button', { name: 'New crew', exact: true })).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+Shift+t') // New crew is Dev mode only; the fixture resets Dev mode per test
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await sh(page).getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'New crew', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'New crew' })).toBeVisible()
  await page.keyboard.type('Rowers')
  await page.keyboard.press('Enter')
  // Crews stay one grouped row under a Crews heading (not a section named after the crew).
  await expect(sh(page).locator('.rail-sec-head', { hasText: 'Crews' })).toBeVisible()
  await expect(sh(page).locator('.rail-row-crew', { hasText: 'Rowers' })).toBeVisible()
  await shot('expanded')
  await expect(sh(page).locator('.rail-row', { hasText: 'Bot 01' }).locator('.rail-row-prev')).toContainText('hello from the sidebar test')
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await expect(page.locator('.palette input')).toBeFocused()
  await shot('search-expanded')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'New bot', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await shot('newbot-expanded')
  await page.keyboard.press('Escape')
  await dragRail(page, -400)
  await expect(sh(page)).not.toHaveClass(/wide/)
})

test('journey 3: chat send, double text, correction, reaction, reply, question cards', async ({ page, env }, info) => {
  const shot = shooter(page, 'chat', info)
  const restore = script(env.fakeScript, {
    multi: { match: 'quiz me multi', tool: 'ask_owner', input: { title: 'Which days work?', multi: true, options: [{ id: 'mon', label: 'Monday' }, { id: 'tue', label: 'Tuesday' }, { id: 'wed', label: 'Wednesday' }] } },
    single: { match: 'quiz me single', tool: 'ask_owner', input: { title: 'Pick a tone', options: [{ id: 'f', label: 'Formal' }, { id: 'c', label: 'Casual' }] } },
  })
  try {
    await openBot(page, 'Bot 02')
    await shot('empty')
    await send(page, 'first message')
    await echoed(page, 'first message')
    await shot('sent')
    // double text: two sends back to back, then a correction while the turn runs
    await send(page, 'double one')
    await send(page, 'double two')
    await send(page, 'correction: I meant three')
    await expect(page.locator('.transcript')).toContainText('double two', { timeout: 20_000 })
    await expect(page.locator('.transcript')).toContainText('I meant three')
    await expect(page.locator('.composer')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Send to the running turn' })).toHaveCount(0, { timeout: 30_000 })
    await shot('double-text')
    // reaction + reply
    const reply = page.locator('.transcript').getByText('Mock reply:').first()
    // the bar of the hovered reply itself: an earlier message's bar sits first in the DOM and is covered by its neighbours
    const bar = page.locator('.assistant.msg').filter({ hasText: 'Mock reply:' }).first().locator('.reaction-bar')
    await reply.hover()
    await expect(bar).toBeVisible()
    await shot('hover-bar')
    await bar.getByRole('button', { name: 'Add reaction' }).click()
    await bar.getByRole('button', { name: /^React / }).first().click()
    await expect(page.locator('.reaction-pill.mine')).toHaveCount(1)
    await shot('reaction')
    await reply.hover()
    await bar.getByRole('button', { name: 'More actions' }).click()
    await expect(page.getByRole('menuitem', { name: 'Copy' })).toBeVisible()
    await page.getByRole('menuitem', { name: 'Quote' }).click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue(/^> /)
    await page.getByRole('textbox', { name: 'Message' }).fill('')
    // selecting transcript text offers "Add to chat"
    await reply.selectText()
    await page.getByRole('button', { name: 'Add to chat' }).click()
    await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue(/^> Mock reply/)
    await page.getByRole('textbox', { name: 'Message' }).fill('')
    await reply.hover()
    await bar.getByRole('button', { name: 'Reply' }).click()
    await expect(page.getByRole('button', { name: 'Cancel reply' })).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeFocused()
    await shot('reply-chip')
    await send(page, 'threaded answer')
    await expect(page.locator('.quote-line').first()).toBeVisible({ timeout: 20_000 })
    await shot('reply-sent')
    // question card: multi-select
    await page.locator('.composer textarea').fill('quiz me multi')
    await page.locator('.composer button.send').click()
    const t = page.locator('.transcript')
    await expect(t.getByText('Which days work?')).toBeVisible({ timeout: 20_000 })
    await expect(t.getByText('Which days work?')).toBeInViewport() // sending scrolls back to the newest even after scrolling up to react to an old message
    await shot('question-multi')
    await expect(t.getByRole('button', { name: 'Send', exact: true }).first()).toBeDisabled()
    await t.getByRole('checkbox', { name: 'Monday' }).check()
    await t.getByRole('checkbox', { name: 'Wednesday' }).check()
    await t.getByRole('button', { name: 'Send', exact: true }).first().click()
    await expect(t.getByText('Monday, Wednesday').first()).toBeVisible()
    await shot('question-multi-answered')
    // question card: single + Other free text
    await page.locator('.composer textarea').fill('quiz me single')
    await page.locator('.composer button.send').click()
    await expect(t.getByText('Pick a tone')).toBeVisible({ timeout: 20_000 })
    await shot('question-single')
    await t.getByLabel('Other answer').fill('Playful')
    await t.getByLabel('Other answer').press('Enter')
    await expect(t.getByText('Other: Playful').first()).toBeVisible()
    await shot('question-other-answered')
  } finally { restore() }
})

test('journey 4: genui card in chat, open in panel', async ({ page, env }, info) => {
  const shot = shooter(page, 'genui', info)
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
    return r.json() as Promise<any>
  }
  const a = await call('POST', '/api/agents', { name: 'Journey Gen' })
  await call('PATCH', `/api/agents/${a.id}`, { plugins: [...new Set([...(a.plugins ?? []), 'genui'])] })
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBot(page, 'Journey Gen')
  await send(page, GOLDEN.find((c) => c.id === 'sales-bar-chart')!.prompt)
  const card = page.locator('.transcript .gu-card-chat:not([aria-busy]) .genui:not([data-streaming])').first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  const panel = page.locator('aside.right-pane')
  await expect(panel).toHaveCount(0) // a fresh artifact no longer opens itself (#217); the card stays in the chat
  await shot('card-in-chat')
  await page.getByRole('button', { name: 'Open in panel' }).click()
  await expect(panel.locator('.genui')).toBeVisible()
  await shot('opened-in-panel')
  await page.keyboard.press('Escape')
})

test('journey 5: settings, bubbles, dev budget, google permissions, backup', async ({ page, env }, info) => {
  const shot = shooter(page, 'settings', info)
  execFileSync('sqlite3', [join(env.root, 'data', 'server.db'), `INSERT OR REPLACE INTO google_account(id, agent_id, data) VALUES('acct1', NULL, '${JSON.stringify({ id: 'acct1', email: 'sam@example.com', color: 'blue', refresh: 'x', connectedAt: Date.now(), perms: { gmail: 'read', calendar: 'read', drive: 'read' } })}')`])
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'General' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Model', exact: true })).toHaveCount(0) // Model lives on Models and per Bot
  await expect(page.getByRole('combobox', { name: 'Autonomy', exact: true })).toHaveCount(0) // the level lives on the Autonomy page now (its nav tab also carries the label)
  await shot('general')
  // Agent loop (the old Limits page) only exists in Dev mode
  await expect(page.getByRole('tab', { name: 'Agent loop' })).toHaveCount(0)
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await page.getByRole('tab', { name: 'Appearance' }).click() // Message bubbles live on Appearance, under More
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click()))
  const bubbles = page.getByLabel('Message bubbles')
  await bubbles.selectOption('off')
  await expect(bubbles).toHaveValue('off')
  await shot('bubbles-off')
  await bubbles.selectOption('auto')
  await page.getByRole('tab', { name: 'Agent loop' }).click()
  await expect(page.getByRole('heading', { name: 'Agent loop' })).toBeVisible()
  await shot('limits')
  // Daily caps live in Bots & Models › Spending caps (Agent loop does not duplicate them)
  await page.getByRole('tab', { name: 'Bots & Models' }).click()
  const cap = page.getByLabel('All Bots (USD)')
  await cap.fill('5')
  await page.getByRole('button', { name: 'Save limits' }).click()
  await shot('limits-capped')
  await page.getByRole('switch', { name: 'Dev mode' }).click().catch(() => {})
  // Google account permissions
  await page.getByRole('tab', { name: 'Connections', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Apps', exact: true })).toBeVisible()
  await shot('apps')
  await page.getByRole('button', { name: /Google/ }).first().click()
  await expect(page.locator('strong', { hasText: 'sam@example.com' })).toBeVisible()
  await shot('google-account')
  await expect(page.getByLabel('Gmail access')).toHaveValue('read')
  await expect(page.getByLabel('Calendar & Tasks access')).toHaveValue('read')
  await expect(page.getByLabel('Drive, Docs & Sheets access')).toHaveValue('read')
  await page.getByLabel('Gmail access').scrollIntoViewIfNeeded()
  await shot('google-permissions')
  // Backups live under Privacy & Approvals (the Backup app card points there)
  await page.locator('.back', { hasText: 'Apps' }).click()
  await page.getByRole('tab', { name: 'Privacy & Approvals', exact: true }).click()
  await expect(page.getByRole('heading', { name: /Backup/ }).first()).toBeVisible()
  await shot('backup')
})

test('journey 7: settings apps tab, plugins section, dev gates voice engines', async ({ page }, info) => {
  const shot = shooter(page, 'settings-apps', info)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  await page.getByRole('tab', { name: 'General' }).click()
  if (await dev.getAttribute('aria-checked') === 'true') await dev.click()
  // Dev mode off: model, autonomy, notifications. The tour and voice engines are Dev-only.
  await expect(page.getByRole('tab', { name: 'Bots & Models' })).toHaveCount(1) // visible without Dev mode since #284
  await page.getByRole('tab', { name: 'General', exact: true }).click() // Voice lives on General
  await expect(page.getByLabel('Dictation')).toHaveCount(0)
  await expect(page.getByLabel('Talk mode engine')).toHaveCount(0)
  await expect(page.getByRole('slider', { name: 'Live voice speed' })).toBeVisible() // hands-free is always on: no switch (88f98196)
  await page.getByRole('tab', { name: 'General' }).click()
  await expect(page.getByRole('button', { name: 'Replay' })).toHaveCount(0) // the tour was replaced by the setup wizard (#286)
  await page.getByRole('tab', { name: 'Connections', exact: true }).click()
  const apps = page.getByRole('region', { name: 'Apps', exact: true })
  const plugins = page.getByRole('region', { name: 'Plugins', exact: true })
  await expect(apps).toBeVisible()
  await expect(plugins).toBeVisible()
  await expect(plugins.getByRole('button', { name: /Meetings/ })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Get more plugins' })).toHaveCount(0)
  await shot('apps-tab')
  // a card opens its own settings, and Back returns to the grid
  await plugins.getByRole('button', { name: /Meetings/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Meetings' })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Meetings on for the whole app' })).toBeVisible()
  await shot('plugin-settings')
  await page.locator('.back', { hasText: 'Apps' }).click()
  await expect(plugins).toBeVisible()
  // Dev mode on: the Voice engines page, the Bots & Models extras under More, and the catalog under Engines & plugins
  await dev.click().catch(async () => { await page.getByRole('tab', { name: 'General' }).click(); await dev.click() })
  await page.getByRole('tab', { name: 'Bots & Models' }).click()
  await page.locator('.settings-page .more-toggle').click()
  await expect(page.getByLabel('Reviewer model')).toBeVisible()
  await shot('models-voice')
  await page.getByRole('tab', { name: 'Voice engines', exact: true }).click()
  await expect(page.getByLabel('Dictation')).toBeVisible()
  await page.getByRole('tab', { name: 'General', exact: true }).click()
  await expect(page.getByRole('slider', { name: 'Live voice speed' })).toBeVisible()
  await page.getByRole('tab', { name: 'Engines & plugins', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Get more plugins' })).toBeVisible()
  await page.getByRole('tab', { name: 'General' }).click()
  await expect(page.getByRole('button', { name: 'Set up again' })).toBeVisible() // #286 replaced Replay tour
  await dev.click()
})

test('journey 6: a subagent opens its conversation, a coding session opens its transcript', async ({ page, env }, info) => {
  const shot = shooter(page, 'bot-details', info)
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const a = await call('POST', '/api/agents', { name: 'Detail Bot' })
  // Two running subagent tasks (the Subagents tab lists only running ones since 84c30975), written straight into the tasks collection (a real subagent would only echo under the fake model).
  const long = `# Report heading\n\n${'unbrokenwordwithnospaces'.repeat(40)}\n\n\`\`\`ts\n${Array.from({ length: 40 }, (_, i) => `const veryLongIdentifierNumber${i} = computeSomething(${'argument'.repeat(12)})`).join('\n')}\n\`\`\`\n\n## Second heading\n\nDone.`
  const now = Date.now()
  const rows = [
    { id: 'task-long', agentId: a.id, kind: 'subagent', title: 'Long report', status: 'running', worker: 'task-long', result: long, startedAt: now - 2000 },
    { id: 'task-short', agentId: a.id, kind: 'subagent', title: 'Short note', status: 'running', worker: 'task-short', result: 'All fine.', startedAt: now - 5000 },
  ]
  for (const t of rows) execFileSync('sqlite3', [join(env.root, 'data', 'server.db'), `INSERT OR REPLACE INTO tasks(id, agent_id, data) VALUES('${t.id}', '${a.id}', '${JSON.stringify(t).replace(/'/g, "''")}')`])
  await page.evaluate(() => (window as any).desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBot(page, 'Detail Bot')
  await page.getByRole('button', { name: 'Show side panel' }).click()
  const pane = page.locator('.pane-body')
  await expect(pane).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Coding' })).toHaveCount(0) // appears once a session is active
  await page.getByRole('tab', { name: 'Subagents' }).click()
  await expect(pane.getByRole('heading', { name: 'Memory', exact: true })).toHaveCount(0)
  await expect(pane.getByRole('heading', { name: 'Routines', exact: true })).toHaveCount(0)
  await expect(pane.getByRole('button', { name: 'Add routine' })).toHaveCount(0)
  await shot('subagents')

  const rowsL = page.locator('.task-list > li')
  await expect(rowsL).toHaveCount(2)
  const head = rowsL.nth(0).locator('button.task-head')
  await expect(head).toContainText('Long report')
  await expect(head).not.toHaveAttribute('aria-expanded', /.*/)
  await shot('tasks-folded')
  await head.click()
  const log = pane.getByRole('log', { name: 'Helper conversation' })
  await expect(log).toBeVisible()
  await expect(log.locator('h1, h2').first()).toBeVisible()
  await expect(log.locator('pre').first()).toBeVisible()
  await expect(log.getByRole('button', { name: /Approve|Deny|Allow|Run/ })).toHaveCount(0)
  await shot('task-expanded')
  const noHScroll = (sel: string) => page.locator(sel).first().evaluate((el) => el.scrollWidth <= el.clientWidth)
  expect(await noHScroll('.pane-body'), 'pane-body does not scroll sideways').toBe(true)
  expect(await noHScroll('.subagent-log'), 'the conversation does not scroll sideways').toBe(true)
  await pane.getByRole('button', { name: 'Back' }).click()
  await expect(page.locator('.task-list > li')).toHaveCount(2)
  await shot('routines-memory-reachable')

  // A real repo for Claude Code, then the Bot starts a session the way it does in chat.
  const repo = join(env.root, 'throwaway-repo')
  mkdirSync(repo, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo })
  git('init', '-q'); writeFileSync(join(repo, 'a.txt'), 'hi\n'); git('add', '.'); git('commit', '-q', '-m', 'init')
  await call('POST', '/api/claude-code/repos', { path: repo })
  const restore = script(env.fakeScript, {
    code: { match: 'start a coding session', tool: 'claude_code_start', input: { repo, prompt: 'Add a greeting file', title: 'Add greeting' } },
  })
  try {
    await send(page, 'please start a coding session')
    await expect(page.locator('.transcript').getByRole('group', { name: /Coding "Add greeting"/ })).toHaveCount(0)
    await expect(page.getByRole('group', { name: 'Code' })).toHaveCount(0)
    await page.getByRole('tab', { name: 'Coding' }).click() // now active
    const row = page.locator('.pane-body').getByRole('button', { name: /Add greeting/ })
    await expect(row).toBeVisible({ timeout: 30_000 })
    await shot('coding-tab')
    await row.click()
    const panel = page.locator('.side-panel')
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('heading', { name: 'Add greeting' })).toBeVisible()
    await panel.getByRole('radio', { name: 'Summary' }).click() // Terminal is the default view; the read-only transcript is Summary
    await expect(panel.locator('.code-activity')).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Steer', exact: true })).toHaveCount(0)
    await expect(panel.getByRole('button', { name: 'Resume' })).toHaveCount(0)
    await expect(panel.getByRole('button', { name: 'Queue merge' })).toHaveCount(0)
    await shot('coding-panel')
  } finally { restore() }
})
