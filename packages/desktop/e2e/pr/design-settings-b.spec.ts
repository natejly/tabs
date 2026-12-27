import type { ElectronApplication, Page } from '@playwright/test'
import { boxOf, expect, setMainSize, stubApi, test } from '../fixtures'
import { enableDevMode, openFolds, openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// Settings › Safety, Connections, Serving, Models sign-in and the Dev mode pages: measured on the page, so a row that squeezes, jumps or shouts again fails here.
type Env = { url: string; token: string; app: ElectronApplication }
const HOUR = 3_600_000
const settings = (page: Page) => page.locator('.settings-page')
const top = (page: Page) => page.locator('[role=dialog]:not(.settings-modal)').last()
const get = async (env: Env, path: string) => (await fetch(env.url + path, { headers: { authorization: `Bearer ${env.token}` } })).json()
const shot = (page: Page, theme: string, name: string) => page.screenshot({ path: shotPath('design-settings-b', `${name}-${theme}.png`) })
const sideways = (page: Page) => page.locator('.settings-body').evaluate((e) => e.scrollWidth - e.clientWidth)

/** Answers a desktop call with `value` until the test ends. */
const fake = (app: ElectronApplication, channel: string, value: unknown) => app.evaluate(({ ipcMain }, [ch, v]) => {
  const g = globalThis as unknown as { __dsb?: Map<string, unknown> }
  const all = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers
  const kept = (g.__dsb ??= new Map())
  if (!kept.has(ch as string)) kept.set(ch as string, all.get(ch as string))
  all.set(ch as string, () => v)
}, [channel, value] as const)
test.afterEach(async ({ env, page, size }) => {
  await env.app.evaluate(({ ipcMain }) => {
    const g = globalThis as unknown as { __dsb?: Map<string, unknown> }
    const all = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers
    for (const [ch, h] of g.__dsb ?? []) if (h) all.set(ch, h); else all.delete(ch)
    g.__dsb = undefined
  })
  await setMainSize(env.app, page, size.width, size.height)
})

const BACKENDS = [
  { id: 'local', name: 'desk', url: 'http://localhost:4999', kind: 'local', pairedAt: 1, lastUsedAt: 1, active: true, running: true, removable: false, routes: [], pinned: false, mcpUrl: 'http://localhost:4999/mcp' },
  { id: 'b1', name: 'studio', url: 'https://studio.example.test', kind: 'remote', pairedAt: 1, lastUsedAt: 1, active: false, running: false, removable: true, routes: [], pinned: false, mcpUrl: 'https://studio.example.test/mcp' },
  { id: 'b2', name: 'basement', url: 'http://100.64.0.9:4999', kind: 'remote', pairedAt: 1, lastUsedAt: 1, active: false, running: false, removable: true, routes: [], pinned: false, mcpUrl: 'http://100.64.0.9:4999/mcp' },
]
const commands = (level: string, capped = false) => ({ setting: 'match', level, follows: { id: 'x', name: 'desk' }, ...(capped ? { capped } : {}) })
const DEVICES = [
  { id: 'd0', label: 'desk', platform: 'linux', kind: 'home', online: true, lastSeen: Date.now(), canRunAgents: true, revocable: false, secrets: true, commands: commands('ask'), cloud: true, local: true },
  { id: 'd1', label: 'studio', platform: 'darwin', kind: 'computer', online: true, lastSeen: Date.now(), canRunAgents: true, revocable: true, secrets: false, grant: 'owner', commands: commands('ask') },
  { id: 'd2', label: 'basement server (rack 2)', platform: 'linux', kind: 'computer', online: false, lastSeen: Date.now() - 50 * HOUR, canRunAgents: true, revocable: true, secrets: true, grant: 'device', scope: 'code', commands: commands('never', true), addedBy: 'studio' },
  { id: 'd3', label: 'Pocket phone', platform: 'ios', kind: 'phone', online: false, lastSeen: Date.now() - 2 * HOUR, canRunAgents: false, revocable: true, grant: 'owner' },
]

test('Serving: a device is one name line, then its own setting rows; no row has a blue button; a wrong code is said under the code', async ({ page, env, boot, theme }) => {
  await fake(env.app, 'desktop:listBackends', BACKENDS)
  await fake(env.app, 'desktop:backendStatus', { local: 'online', b1: 'online', b2: 'offline' })
  await fake(env.app, 'desktop:tailnetComputers', [{ name: 'studio', os: 'macOS', online: true, url: 'https://studio.example.test', paired: true, backendId: 'b1' }, { name: 'laptop', os: 'windows', online: true, url: 'https://laptop.example.test' }])
  await fake(env.app, 'desktop:localServing', { state: 'on', ip: '100.64.0.1', address: 'http://100.64.0.1:4999', reachable: true, autoPair: true })
  await fake(env.app, 'desktop:localComputers', [])
  await fake(env.app, 'desktop:pairWithHome', { ok: false, error: 'That code is wrong or has expired. Get a new one on the other computer.' })
  await stubApi(page, /^\/api\/devices$/, () => ({ json: DEVICES }))
  await boot()
  await openSettingsPage(page, 'backends')
  const rows = settings(page).locator('.device-list > li')
  await expect(rows).toHaveCount(4)
  for (const [w, h] of [[900, 600], [1600, 1000]] as const) {
    await setMainSize(env.app, page, w, h)
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(w)
    for (const d of DEVICES) {
      const row = rows.filter({ hasText: d.label }).filter({ has: page.getByRole('button', { name: d.id === 'd0' ? /Rename/ : /Revoke/ }) }).first()
      const name = row.getByText(d.label, { exact: true }).first()
      expect(await name.evaluate((e) => e.scrollWidth - e.clientWidth), `${d.label} is cut at ${w}`).toBeLessThanOrEqual(0)
      const line = await name.evaluate((e) => e.getClientRects().length)
      expect(line, `${d.label} wraps at ${w}`).toBe(1)
      if (d.kind === 'phone') continue
      const sel = await boxOf(row.getByRole('combobox', { name: `Commands on ${d.label}` })), sw = await boxOf(row.getByRole('switch'))
      expect(Math.abs(sel.x + sel.width - sw.x - sw.width), `${d.label}: menu and switch end on one line at ${w}`).toBeLessThanOrEqual(1)
      expect(sw.y, `${d.label}: the switch is under the menu at ${w}`).toBeGreaterThan(sel.y + sel.height)
    }
    expect(await sideways(page)).toBeLessThanOrEqual(0)
  }
  await expect(rows.filter({ hasText: 'basement server' })).toContainText('Now: Never, because')
  await expect(settings(page).locator('.ui-btn.primary')).toHaveCount(0)
  await expect(settings(page).locator('.set-row', { hasText: 'basement' }).getByRole('button', { name: /^Switch/ }).first()).toBeDisabled()
  await rows.first().scrollIntoViewIfNeeded(); await shot(page, theme, 'serving')

  await settings(page).getByRole('button', { name: 'Enter a code for laptop' }).click()
  await top(page).getByLabel('Pairing code').fill('123456')
  await top(page).getByRole('button', { name: 'Pair', exact: true }).click()
  const error = top(page).getByText('That code is wrong or has expired.')
  await expect(error).toBeVisible()
  const field = await boxOf(top(page).getByLabel('Pairing code')), said = await boxOf(error), pair = await boxOf(top(page).getByRole('button', { name: 'Pair', exact: true }))
  expect(said.y - field.y - field.height, 'the error sits under its field').toBeLessThan(16)
  expect(pair.y).toBeGreaterThan(said.y)
  expect(Math.abs(pair.x + pair.width - field.x - field.width), 'the main button ends where the fields end').toBeLessThanOrEqual(1)
  await expect(top(page).getByLabel('Join link')).toBeHidden()
  await shot(page, theme, 'pair')
  await page.keyboard.press('Escape')
})

const tools = [{ name: 'search_pages', description: 'Use when asked to search the pages you shared. Returns at most 20 rows as JSON.', policy: 'allow', outbound: false }]
async function services(page: Page, env: Env) {
  const base = await get(env, '/api/integrations') as { items: { id: string; name: string; icon: string; homepage?: string; description: string }[] }
  const apps = await get(env, '/api/plugins/manage') as { id: string }[]
  const row = (id: string, more: Record<string, unknown>) => { const i = base.items.find((x) => x.id === id)!; return { id: `mcp:${id}`, name: i.name, icon: i.icon, homepage: i.homepage, integration: id, description: i.description, kind: 'mcp', state: 'ready', usedBy: [], tools, version: '1', enabledGlobally: true, everyBot: true, account: { label: 'sam@example.com' }, ...more } }
  const mine = [row('notion', {}), row('linear', { state: 'needs_connection' }), row('sentry', { state: 'needs_review' })]
  await stubApi(page, /^\/api\/integrations$/, () => ({ json: { items: base.items.map((i) => (mine.some((m) => m.integration === i.id) ? { ...i, state: 'connected' } : i)) } }))
  await stubApi(page, /^\/api\/plugins\/manage$/, () => ({ json: [...apps.filter((a) => !mine.some((m) => m.id === a.id)), ...mine] }))
  await stubApi(page, /^\/api\/apps\/mcp\/servers\//, ({ path }) => ({ json: { id: path.split('/').pop(), name: 'x', url: 'https://mcp.example.test/mcp', lastConnectedAt: Date.now() - HOUR } }))
}
const card = (page: Page, name: string) => settings(page).locator('.app-cell').filter({ has: page.getByText(name, { exact: true }) }).first()

test('Connections: on the grid of the other pages, one card shape, and a state is said once', async ({ page, env, boot, theme }) => {
  await services(page, env); await boot()
  const title = async (name: string) => settings(page).getByRole('heading', { name, exact: true }).evaluate((e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return [Math.round(r.left + parseFloat(c.paddingLeft)), Math.round(r.top), c.fontSize] })
  await openSettingsPage(page, 'Safety')
  const other = await title('Stop everything')
  await openSettingsPage(page, 'Connections')
  await expect(card(page, 'Linear')).toBeVisible()
  await page.locator('.settings-body').evaluate((e) => { e.scrollTop = 0 })
  expect(await title('Connected')).toEqual(other)
  await shot(page, theme, 'connections')
  const onGrid = async (name: string) => { const [x, , size] = await title(name); expect([x, size], name).toEqual([other[0], other[2]]) }
  await onGrid('Skills')

  const kinds = await settings(page).locator('.app-group h3').evaluateAll((hs) => hs.map((h) => Math.round(h.nextElementSibling!.getBoundingClientRect().top - h.getBoundingClientRect().bottom)))
  expect(kinds.length).toBeGreaterThan(1)
  expect(new Set(kinds), 'a kind of service sits 8px above its cards').toEqual(new Set([8]))
  const shapes = await settings(page).locator('.app-cell, .app-grid > .app-card').evaluateAll((cs) => [...new Set(cs.map((c) => { const s = getComputedStyle(c); return `${s.borderRadius} ${s.borderWidth}` }))])
  expect(shapes, 'every card has the same corners and border').toHaveLength(1)

  await expect(card(page, 'Linear').getByText('Sign-in expired')).toHaveCount(1)
  await expect(card(page, 'Linear').getByRole('button', { name: /Sign in again/ })).toHaveClass(/primary/)
  await expect(card(page, 'Sentry').getByText('Review changes')).toHaveCount(1)
  await expect(settings(page).getByText('Not connected', { exact: true })).toHaveCount(0)
  const add = settings(page).getByRole('region', { name: 'Add a service' })
  expect(await add.getByRole('button', { name: /^(Connect|Set up|Add)/ }).count()).toBeGreaterThan(3)
  await expect(add.locator('.ui-btn.primary'), 'a page of things to add has no blue button').toHaveCount(0)

  // An opened service: the way back is a small button on the title's line, and nothing red until it is asked to go.
  await settings(page).locator('button.app-card').filter({ has: page.getByText('Notion', { exact: true }) }).click()
  const back = settings(page).locator('button.back')
  await expect(back).toBeVisible()
  expect((await boxOf(back)).width).toBeLessThan(160)
  const head = settings(page).locator('.page-head')
  await expect(head.locator('.badge')).toHaveText(['Connected'])
  await expect(head.locator('.ui-btn.danger')).toHaveCount(0)
  const ys = await head.locator('.page-actions .ui-btn').evaluateAll((bs) => new Set(bs.map((b) => Math.round(b.getBoundingClientRect().top))).size)
  expect(ys, 'its buttons share one line').toBe(1)
  const tool = settings(page).getByText('Search the pages you shared.', { exact: true })
  await expect(tool, 'a tool says what it does in one line').toBeVisible()
  await shot(page, theme, 'service')
  await head.getByRole('button', { name: 'Disconnect' }).click()
  await expect(page.getByRole('alertdialog', { name: 'Disconnect Notion?' }).locator('.ui-btn.danger')).toHaveText('Disconnect')
  await page.keyboard.press('Escape')
  await openSettingsPage(page, 'data')
  for (const name of ['Library backup', 'Tabs Cloud']) await onGrid(name)
})

test('Backup & storage: without a Google account, backup and cloud ask only for that', async ({ page, boot, theme }) => {
  await boot()
  await openSettingsPage(page, 'data')
  for (const name of ['Library backup', 'Tabs Cloud']) {
    const region = settings(page).getByRole('region', { name, exact: true })
    await expect(region.getByRole('button')).toHaveText(['Connect account'])
    await expect(region.locator('input, select, textarea')).toHaveCount(0)
  }
  await settings(page).getByRole('region', { name: 'Tabs Cloud', exact: true }).scrollIntoViewIfNeeded(); await shot(page, theme, 'needs-google')
})

test('A custom server: the same window for Bots and for coding sessions', async ({ page, boot, theme }) => {
  await boot()
  await openSettingsPage(page, 'Connections')
  const look = async (who: string) => {
    await settings(page).getByRole('button', { name: 'Add a custom server' }).click()
    await top(page).getByRole('button', { name: who }).click()
    const kind = top(page).getByRole('radiogroup', { name: 'Kind of server' })
    await expect(kind).toBeVisible()
    const seen = { title: await top(page).getByRole('heading').first().textContent(), kinds: await kind.getByRole('radio').allTextContents(), on: await kind.getByRole('radio', { checked: true }).textContent(), cancel: await top(page).getByRole('button', { name: 'Cancel' }).getAttribute('class') }
    await kind.getByRole('radio', { name: 'Local command' }).click()
    await expect(top(page).getByLabel('Arguments (one per line)')).toBeVisible()
    await shot(page, theme, `custom-${who.split(' ')[0]!.toLowerCase()}`)
    await page.keyboard.press('Escape'); await expect(page.locator('[role=dialog]:not(.settings-modal)')).toHaveCount(0)
    return seen
  }
  const bots = await look('Bots')
  expect(bots).toMatchObject({ title: 'Add a custom server', kinds: ['Web address', 'Local command'], on: 'Web address' })
  expect(await look('Coding sessions')).toEqual(bots)
})

test('Safety: rows do not jump while they load, the area menus are one width, and nothing unchanged offers a reset', async ({ page, env, boot, theme }) => {
  const apps = await get(env, '/api/plugins/manage')
  let let_go = () => {}
  const held = new Promise<void>((r) => { let_go = r })
  await stubApi(page, /^\/api\/plugins\/manage$/, async () => { await held; return { json: apps } })
  await boot()
  await openSettingsPage(page, 'Safety')
  const area = settings(page).getByRole('region', { name: 'Approvals by area' })
  await expect(area).toBeVisible()
  const below = settings(page).getByRole('region', { name: 'Secret providers' })
  const y = async () => (await boxOf(below)).y + await page.locator('.settings-body').evaluate((e) => e.scrollTop)
  const before = await y()
  let_go()
  await expect(settings(page).getByText('No secrets yet')).toBeVisible()
  expect(Math.abs(await y() - before), 'what is below the late rows stays put').toBeLessThanOrEqual(2)
  await expect(area.locator('.set-row').first()).toContainText('Commands on this computer')
  await expect(area.getByRole('button', { name: /reset|default/i })).toHaveCount(0)
  const widths = await area.locator('select').evaluateAll((ss) => [...new Set(ss.map((s) => Math.round(s.getBoundingClientRect().width)))])
  expect(widths).toHaveLength(1)
  await area.scrollIntoViewIfNeeded(); await shot(page, theme, 'safety')

  await openSettingsPage(page, 'data')
  await expect(settings(page).getByRole('switch', { name: 'Back up my data' })).toBeEnabled()
  await expect(settings(page).getByRole('region', { name: 'Backups' }).locator('input:not([type=checkbox]), select'), 'Backups that are off ask for nothing').toHaveCount(0)
  const backups = settings(page).getByRole('region', { name: 'Backups' }), on = backups.getByRole('switch', { name: 'Back up my data' })
  await on.click() // opens the form; nothing is saved
  await expect(backups.getByLabel('How often')).toBeVisible()
  await backups.scrollIntoViewIfNeeded(); await shot(page, theme, 'backups-on')
  await on.click()
  await expect(backups.locator('input:not([type=checkbox]), select')).toHaveCount(0)
})

test('Models: while the browser is open, the Claude sign-in keeps its buttons on one line, main one last', async ({ page, boot, theme }) => {
  await stubApi(page, /^\/api\/claude-plan\/status$/, () => ({ json: { state: 'signed_out', enabled: false, prewarm: false } }))
  await stubApi(page, /^\/api\/claude-plan\/signin$/, () => ({ json: { phase: 'waiting', needsCode: true, url: 'https://sign-in.example.test' } }))
  await boot()
  await openSettingsPage(page, 'Models')
  const signIn = settings(page).getByRole('button', { name: 'Sign in with Claude' })
  await signIn.click()
  const wait = settings(page).getByRole('button', { name: /Waiting for your browser/ }), cancel = settings(page).getByRole('button', { name: 'Cancel', exact: true })
  await expect(wait).toBeVisible()
  const a = await boxOf(wait), b = await boxOf(cancel), code = await boxOf(settings(page).getByRole('button', { name: 'Continue', exact: true }))
  expect([Math.round(a.y), Math.round(a.height)]).toEqual([Math.round(b.y), Math.round(b.height)])
  expect(b.x + b.width, 'Cancel comes before the main button').toBeLessThanOrEqual(a.x)
  expect(Math.abs(a.x + a.width - code.x - code.width), 'both rows end on one line').toBeLessThanOrEqual(1)
  await shot(page, theme, 'claude-sign-in')
})

test('Dev mode: errors say what became of them once, tables line up and fit, and only Bots with their own context are listed', async ({ page, env, boot, theme }) => {
  const now = Date.now(), ts = new Date(now - 60_000).toISOString()
  const recent = [
    { ts, source: 'server', scope: 'wake.run', level: 'loud', surface: 'background', msg: 'The model did not answer.' },
    { ts, source: 'server', scope: 'push.send', level: 'soft', surface: 'phone', msg: 'The push service refused it.' },
    { ts, source: 'server', scope: 'mcp.connect', level: 'silent', surface: 'connections', msg: 'timeout' },
  ]
  await stubApi(page, /^\/api\/health\/summary$/, () => ({ json: { now, startedAt: now - 9e7, uptimeMs: 9e7, windowHours: 24, recent, bySurface: {}, byLevel: {}, crashes: 0, failedWakes: 1, failedSends: 0, failedPushes: 1, stuckJobs: [], reconnects: 0 } }))
  await boot()
  await enableDevMode(page)
  await setMainSize(env.app, page, 900, 600)
  await openSettingsPage(page, 'advanced/server')
  const errors = settings(page).getByRole('region', { name: 'Recent errors' })
  for (const word of ['Shown to you', 'Logged', 'Hidden']) await expect(errors.getByText(word, { exact: true })).toHaveCount(1)
  await expect(errors).not.toContainText(/loud|silent/)
  const table = settings(page).getByRole('table', { name: 'Processes by category' })
  await expect(table).toBeVisible()
  await openFolds(page)
  await expect.poll(() => sideways(page), { message: 'no page scrolls sideways at 900 wide' }).toBeLessThanOrEqual(0)
  const text = (sel: string) => settings(page).locator(sel).first().evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return Math.round(r.getBoundingClientRect().left) })
  expect(await text('.diag-table th'), 'a table starts where the rows start').toBe(await text('.set-row-label'))
  await table.scrollIntoViewIfNeeded(); await shot(page, theme, 'server-logs')

  const bot = (await get(env, '/api/agents') as { id: string; name: string }[]).find((b) => b.name === 'Bot 02')!
  await fetch(`${env.url}/api/agents/${bot.id}`, { method: 'PATCH', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ context: { contextIndex: false } }) })
  await openSettingsPage(page, 'advanced/tuning')
  const add = settings(page).locator('[data-setting="context.overrides"]')
  await expect(add).toContainText('Every other Bot uses the settings above.')
  await expect(settings(page).getByRole('button', { name: /^Reset Bot/ })).toHaveCount(1)
  await add.scrollIntoViewIfNeeded()
  await shot(page, theme, 'context-overrides')
  await settings(page).getByRole('button', { name: 'Reset Bot 02' }).click()
  await expect(add).toContainText('Every Bot uses the settings above.')
  await add.getByRole('combobox').or(add.getByRole('button')).first().click()
  await page.getByRole('listbox', { name: 'Add a Bot' }).getByRole('option', { name: 'Bot 01' }).click()
  await expect(page.getByRole('tab', { name: 'Context', exact: true })).toHaveAttribute('aria-selected', 'true')
})
