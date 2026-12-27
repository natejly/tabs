import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { gotoUrl, openSessionTab } from '../stage'

// "Send to…" in a tab's menu moves the tab to the chosen Bot, for a web page and for a coding session (whose participants change on the server too).
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

const SHOTS = process.env.SHOTS_DIR ?? join(tmpdir(), 'send-tab-shots')
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-send-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Send me</title><h1>Send me</h1>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('Send to… moves a web tab and a coding session tab to another Bot', async ({ page, env }, info) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const s = await call(env, 'POST', '/api/claude-code/sessions', { path: mkRepo('send-repo'), engine: 'claude-code', workspace: 'current', mode: 'ask', prompt: 'hello', title: 'Send me session' })
  const agents = await call(env, 'GET', '/api/agents') as { id: string; name: string; kind: string }[]
  const from = agents.find((a) => a.id === s.agentId)!, other = agents.find((a) => a.kind === 'bot' && a.id !== from.id && !a.archived)!
  const to = other.id, toName = other.name
  await openBotChat(page, from.name)
  await openSessionTab(page, s.id)
  await expect(page.getByTestId('code-session')).toBeVisible({ timeout: 20_000 })
  await page.keyboard.press('ControlOrMeta+t'); await gotoUrl(page, `http://127.0.0.1:${port}/`)

  const chip = (kind: string) => page.locator(`.top-rail .bs-tab[data-kind="${kind}"]`)
  await expect(chip('web')).toHaveCount(1); await expect(chip('code')).toHaveCount(1)
  const sendTo = async (kind: string) => {
    await chip(kind).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Send to…' }).click()
    await page.getByRole('menu', { name: 'Send to' }).getByRole('menuitem').filter({ has: page.locator('.truncate', { hasText: new RegExp(`^${toName}$`) }) }).click()
    await expect(chip(kind)).toHaveCount(0) // gone from this Bot's strip
  }
  await chip('web').first().click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Move to…' })).toHaveCount(0) // folded into Send to…
  await expect(page.getByRole('menuitem', { name: 'Send to…' })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-menu.png` })
  await page.keyboard.press('Escape')

  await sendTo('web')
  await sendTo('code')
  // The session's participants moved on the server: the receiving Bot is in, the sender is out (and the home moved with it).
  await expect.poll(async () => { const r = await call(env, 'GET', `/api/claude-code/sessions/${s.id}`); return [r.agentId, (r.bots ?? []).includes(to), (r.bots ?? []).includes(from.id)] }, { timeout: 10_000 }).toEqual([to, true, false])

  await page.locator(`.rail .rail-bot[data-id="${to}"]`).click()
  await expect(chip('web')).toHaveCount(1)
  await expect(chip('code')).toHaveCount(1)
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-receiver.png` })
  await page.locator(`.rail .rail-bot[data-id="${from.id}"]`).click()
  await expect(chip('web')).toHaveCount(0)
  await expect(chip('code')).toHaveCount(0)
})

// Right-click a canvas tab -> Send to -> another Bot: the tab leaves this Bot's strip, the canvas now belongs to the other Bot, and its chat gets a note.
const TSX = `import { Section } from 'boathouse/canvas'
export default function Canvas() { return <Section id="s1" title="Send me" /> }
`
test('Send to moves a canvas tab to another Bot and tells it', async ({ page, env, boot }) => {
  test.setTimeout(120_000)
  const api = async (m: string, p: string, body?: unknown) => {
    const r = await fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${m} ${p}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['st-create'] = { match: 'make the send page', tool: 'canvas_create', input: { title: 'Send me', tsx: TSX } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))
  const kite = await api('POST', '/api/agents', { name: 'Kite' })
  const moss = await api('POST', '/api/agents', { name: 'Moss' })
  await boot()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Kite')
  await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea[placeholder^="Message Kite"]')
  await box.fill('make the send page')
  await box.press('Enter')
  const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  await card.getByRole('button', { name: 'Open in new tab' }).click()
  const tab = page.locator('.top-rail .bs-tab[data-kind="canvas"]')
  await expect(tab).toHaveCount(1)

  await tab.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Send to…' }).click()
  await page.getByRole('menuitem', { name: 'Moss' }).click()

  await expect(tab).toHaveCount(0) // gone from Kite's strip
  const cv = (await api('GET', `/api/canvases?agentId=${moss.id}`))[0]
  expect(cv.title).toBe('Send me')
  expect(await api('GET', `/api/canvases?agentId=${kite.id}`)).toHaveLength(0)
  await expect.poll(async () => JSON.stringify((await api('GET', `/api/agents/${moss.id}/transcript`)).entries)).toContain('sent you the canvas')
  await page.locator(`.rail .rail-bot[data-id="${moss.id}"]`).click()
  // The tab is Moss's now (the Stage is hidden on arrival, as after a move, so read the saved state, not the strip).
  const owner = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.includes('boathouse.stage'))!; return (JSON.parse(localStorage.getItem(k)!).items as { kind: string; botId: string }[]).find((i) => i.kind === 'canvas')?.botId })
  expect(owner).toBe(moss.id)
})
