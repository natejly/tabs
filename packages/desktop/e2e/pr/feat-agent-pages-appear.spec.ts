import { execFileSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, openBotChat, shownChat, test } from '../fixtures'
import { openSessionTab, openStagePanel, showChat } from '../stage'
import { shotPath } from '../shot'
import { openSettingsPage } from '../settingsNav'

// A page a coding session or a Bot opens in the app's browser shows up where the owner is, without taking the keyboard; elsewhere it is only a mark on the row (lib/agentPages.ts).
// Loopback fixtures only; two servers, so "a different site" is a different host:port.
test.beforeEach(({}, info) => { for (const d of ['status of 404', 'status of 409']) info.annotations.push({ type: 'allow-console-error', description: d }) })
const srvs: Server[] = []
const urls: string[] = []
test.beforeAll(async () => {
  for (const name of ['First shop', 'Second shop']) {
    const s = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<title>${name} ${(req.url ?? '/').slice(1)}</title><body style="font:20px sans-serif;background:#fff;color:#111"><h1>${name} ${(req.url ?? '/').slice(1)}</h1><input autofocus aria-label="Grab"><a href="#x">More</a>`) })
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
    srvs.push(s); urls.push(`http://127.0.0.1:${(s.address() as AddressInfo).port}/`)
  }
})
test.afterAll(() => { for (const s of srvs) s.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const approving = (env: Env) => setInterval(() => { void call(env, 'GET', '/api/approvals').then((l: any[]) => l.forEach((a) => call(env, 'POST', `/api/approvals/${a.approvalId}/resolve`, { resolution: 'allow-once', actionHash: a.actionHash }).catch(() => {}))).catch(() => {}) }, 400)
const mkRepo = () => { const d = join(mkdtempSync(join(tmpdir(), 'ap-')), 'ap-repo'); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }

test('a coding session page: beside when on screen, a mark when not, gone once closed until a new site', async ({ page, env }, info) => {
  test.setTimeout(300_000)
  const shot = async (n: string) => { await page.waitForTimeout(600); await page.screenshot({ path: shotPath('agent-pages', `${info.project.name}-${n}.png`) }) }
  await call(env, 'PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const s = await call(env, 'POST', '/api/claude-code/sessions', { path: mkRepo(), engine: 'claude-code', workspace: 'current', mode: 'ask', prompt: 'hello' })
  const a = (await call(env, 'GET', '/api/agents')).find((b: { id: string }) => b.id === s.agentId)
  await call(env, 'PATCH', `/api/agents/${a.id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const approve = approving(env)
  try {
    await openBotChat(page, a.name)
    await openSessionTab(page, s.id)
    const tab = page.getByTestId('code-session')
    await expect(tab).toBeVisible({ timeout: 20_000 })
    const msg = tab.getByLabel('Message to the session')
    const said = async (): Promise<number> => (JSON.stringify(await call(env, 'GET', `/api/claude-code/sessions/${s.id}/events`)).match(/Fake browse read:/g) ?? []).length
    let n = 0
    const send = async (url: string) => { await msg.fill(`browse ${url}`); await msg.press('Enter') }
    const done = async () => { n++; await expect.poll(said, { timeout: 60_000 }).toBeGreaterThanOrEqual(n) }
    const pageItem = page.locator('.stage-item[data-kind="botweb"]:not(.kept)')
    const codeItem = page.locator('.stage-item[data-kind="code"]:not(.kept)')
    const floating = page.getByTestId('floating-preview')

    // 1. On screen: beside the session, and the composer keeps the keyboard while the owner types.
    await send(urls[0]!)
    await msg.pressSequentially('still typing')
    await done()
    await expect(pageItem).toBeVisible()
    await expect(codeItem).toBeVisible()
    const [c, p] = [(await codeItem.boundingBox())!, (await pageItem.boundingBox())!]
    expect(p.x, 'the page is right of the session').toBeGreaterThan(c.x + c.width - 2)
    await msg.pressSequentially(' more')
    await expect(msg).toBeFocused()
    await expect(msg).toHaveValue('still typing more')
    await expect(floating).toHaveCount(0)
    await shot('1-beside')

    // 2. The owner closes the page: the same site does not bring it back, a different one does.
    const closePage = () => page.locator('.bs-tab[data-kind="botweb"] .bs-x').dispatchEvent('click')
    await closePage()
    await expect(pageItem).toHaveCount(0)
    await msg.fill('')
    await send(`${urls[0]}again`); await done()
    await page.waitForTimeout(1500)
    await expect(pageItem).toHaveCount(0)
    await expect(floating).toHaveCount(0)
    await shot('2-closed')
    await send(urls[1]!); await done()
    await expect(pageItem).toBeVisible()
    await expect(codeItem).toBeVisible()
    await expect(page.locator('.bs-tab[data-kind="botweb"]'), 'one page tab, reused').toHaveCount(1)

    // 3. Not on screen (another tab in front): nothing pops up, the session's tab and row are marked; going back shows it.
    await closePage()
    await send(urls[0]!)
    await openStagePanel(page, 'Details')
    await done()
    await page.waitForTimeout(1500)
    await expect(pageItem).toHaveCount(0)
    await expect(floating).toHaveCount(0)
    await expect(codeItem).toHaveCount(0)
    await expect(page.locator('.bs-tab[data-kind="code"][data-new]').first()).toBeAttached()
    await shot('3-tab-in-front')
    await openSessionTab(page, s.id).catch(() => {})
    await expect(codeItem).toBeVisible()
    await expect(pageItem).toBeVisible()
  } finally { clearInterval(approve) }
})

test('a Bot page: beside its chat, a rail mark when the Bot is elsewhere, floating when the setting says so', async ({ page, env }, info) => {
  test.setTimeout(300_000)
  const shot = async (n: string) => { await page.waitForTimeout(600); await page.screenshot({ path: shotPath('agent-pages', `${info.project.name}-${n}.png`) }) }
  const id = (await call(env, 'GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  await call(env, 'PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call(env, 'GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call(env, 'PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const find = { tool: 'tool_search', input: { query: 'boathouse_browser' } }
  const step = (url: string) => ({ tool: 'boathouse_browser', input: { action: 'navigate', url } })
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), one: { match: 'ap one', steps: [find, step(urls[0]!)] }, two: { match: 'ap two', steps: [find, step(urls[1]!)] } }))
  await page.reload(); await page.locator('.rail').waitFor()
  const approve = approving(env)
  try {
    const tile = page.locator(`.rail .rail-bot[data-id="${id}"]`)
    const other = page.locator(`.rail .rail-bot:not([data-id="${id}"])`).nth(1)
    const run = async (text: string) => {
      const count = async () => ((await call(env, 'GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser' && e.body.output).length
      const n = await count()
      await call(env, 'POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
      await expect.poll(count, { timeout: 60_000 }).toBeGreaterThan(n)
    }
    const pageItem = page.locator('.stage-item[data-kind="botweb"]:not(.kept)')
    const floating = page.getByTestId('floating-preview')
    const stage = page.locator('.chat-stage')

    // Not on screen: nothing pops up, the Bot's row is marked.
    await other.click()
    await run('ap one')
    await expect(tile.getByTestId('page-mark')).toBeVisible()
    await page.waitForTimeout(1000)
    await expect(pageItem).toHaveCount(0)
    await expect(floating).toHaveCount(0)
    await shot('4-rail-mark')

    // Coming to the Bot shows it beside the chat, mark gone.
    await tile.click()
    await expect(pageItem).toBeVisible()
    await expect(stage).toHaveAttribute('data-stage', 'on')
    await expect(tile.getByTestId('page-mark')).toHaveCount(0)

    // Hidden by the owner: the same site stays away, a different one comes back while the composer keeps the keyboard.
    await page.keyboard.press('ControlOrMeta+u')
    await expect(stage).toHaveAttribute('data-stage', 'off')
    await run('ap one')
    await page.waitForTimeout(1500)
    await expect(stage).toHaveAttribute('data-stage', 'off')
    const box = shownChat(page).box
    await box.click(); await box.pressSequentially('half a')
    await run('ap two')
    await expect(pageItem).toBeVisible()
    await box.pressSequentially(' thought')
    await expect(box).toBeFocused()
    await expect(box).toHaveValue('half a thought')
    await shot('5-bot-beside')

    // Floating, by the setting.
    await page.keyboard.press('ControlOrMeta+u')
    await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), agentPages: 'floating' })
    await box.click()
    await run('ap one')
    await expect(floating).toBeVisible()
    await expect(stage).toHaveAttribute('data-stage', 'off')
    await expect(box).toBeFocused()
    await shot('6-floating')
    // The player sits above the composer, and the page is drawn over its frame, not under it.
    const layout = await page.evaluate(() => {
      const fp = document.querySelector<HTMLElement>('.fp')!, z = (e: Element) => +getComputedStyle(e).zIndex
      const tops = [...document.querySelectorAll('.composer-wrap > *')].map((c) => c.getBoundingClientRect()).filter((r) => r.height > 0 && r.width > 0).map((r) => r.top)
      return { bottom: fp.getBoundingClientRect().bottom, composer: Math.min(...tops), frame: z(fp), views: z(document.querySelector('.bw-layer')!) }
    })
    expect(layout.bottom).toBeLessThanOrEqual(layout.composer + 1)
    expect(layout.frame).toBeLessThan(layout.views)
    await page.getByTestId('floating-preview-dock').click()
    await expect(floating).toHaveCount(0)

    // Don't show.
    await page.keyboard.press('ControlOrMeta+u')
    await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), agentPages: 'off' })
    await run('ap two')
    await page.waitForTimeout(1500)
    await expect(floating).toHaveCount(0)
    await expect(stage).toHaveAttribute('data-stage', 'off')

    // The choice is one select in Settings.
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Browser')
    const row = page.locator('[data-setting="general.agent-pages"]')
    await row.scrollIntoViewIfNeeded()
    await expect(row).toContainText('Show pages agents open')
    await shot('7-setting')
  } finally {
    clearInterval(approve)
    await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), agentPages: 'beside' })
  }
})
