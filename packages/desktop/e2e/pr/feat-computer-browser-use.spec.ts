import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { showChat } from '../stage'

// The Bot's browser in the real app: a new page is listed by navigate, a whole form goes in with one call behind one card that shows every field, and text lands on a tab nobody has clicked.
let srv: Server, port = 0
const got: string[] = []
const FORM = `<!doctype html><title>Sign up</title><body style="font:16px sans-serif;margin:24px"><h1>Sign up</h1><form id="f" onsubmit="event.preventDefault();fetch('/log?'+new URLSearchParams(new FormData(f)));out.textContent='Saved'">
<p><label>First name <input name="first"></label><p><label>City <input name="city"></label><p><label>Country <select name="country"><option>Spain</option><option>Japan</option></select></label><p><label><input type="checkbox" name="news"> Keep me posted</label><p><button>Save</button></form><p id="out"></p>`
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    if (req.url!.startsWith('/log?')) { got.push(req.url!.slice(5)); return void res.end('ok') }
    res.setHeader('content-type', 'text/html'); res.end(FORM)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('a form is filled with one call, one card that lists the fields, on a fresh tab', async ({ page, env, theme, size }) => {
  test.setTimeout(240_000)
  mkdirSync(shotPath('computer-browser-use'), { recursive: true })
  const call = async (m: string, p: string, body?: unknown): Promise<any> => {
    const r = await fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`)
    return r.json()
  }
  const me = ((await call('GET', '/api/agents')) as { id: string; name: string; plugins?: string[] }[]).find((b) => b.name === 'Bot 06')!
  const id = me.id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(me.plugins ?? []), 'boathouse-browser'])] })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail .rail-bot[data-id="${id}"]`).click(); await showChat(page)
  const outputs = async (): Promise<string[]> => ((await call('GET', `/api/agents/${id}/transcript?limit=200`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
  const approve = async () => { for (const a of (await call('GET', '/api/approvals')) as { approvalId: string; actionHash: string }[]) await call('POST', `/api/approvals/${a.approvalId}/resolve`, { resolution: 'allow-once', actionHash: a.actionHash }) }
  const run = async (key: string, input: Record<string, unknown>) => {
    writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), [key]: { match: key, steps: [{ tool: 'tool_search', input: { query: 'boathouse_browser' } }, { tool: 'boathouse_browser', input }] } }))
    const n = (await outputs()).length
    await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: key })
    return { done: async () => { await expect.poll(async () => (await outputs()).filter(Boolean).length, { timeout: 60_000 }).toBeGreaterThan(n); return (await outputs()).at(-1)! } }
  }
  const nav = await run('cbu-open', { action: 'navigate', url: `http://127.0.0.1:${port}/` })
  await expect.poll(async () => (await call('GET', '/api/approvals')).length, { timeout: 60_000 }).toBeGreaterThan(0)
  await approve()
  const opened = await nav.done()
  const snapshotId = /snapshotId: (\w+)/.exec(opened)?.[1] ?? ''
  const ref = (what: string) => new RegExp(`\\[(e\\d+)\\] ${what}`).exec(opened)?.[1] ?? ''
  expect(opened, 'navigate lists the small page').toMatch(/\[e\d+\] textbox "First name"/)

  const fill = await run('cbu-fill', { action: 'fill', snapshotId, fields: [{ ref: ref('textbox "First name"'), text: 'Ada' }, { ref: ref('textbox "City"'), text: 'Kyoto' }, { ref: ref('combobox "Country"'), text: 'Japan' }, { ref: ref('checkbox "Keep me posted"'), text: 'true' }] })
  await showChat(page)
  const card = page.getByRole('group', { name: "Approval: Use the Bot's browser?" })
  await expect(card).toContainText('Fill 4 fields', { timeout: 60_000 })
  await card.getByRole('button', { name: 'Details' }).click()
  for (const t of ['First name', 'Ada', 'Kyoto', 'Japan', 'Ticked']) await expect(card.getByText(t).first()).toBeVisible()
  await page.waitForTimeout(600)
  await page.screenshot({ path: shotPath('computer-browser-use', `${size.width > 1000 ? 'large' : 'small'}-fill-card-${theme}.png`) })
  await approve()
  expect(await fill.done()).toContain('Filled 4 of 4 fields.')

  const save = await run('cbu-save', { action: 'click', snapshotId, ref: ref('button "Save"') })
  await expect.poll(async () => (await call('GET', '/api/approvals')).length, { timeout: 60_000 }).toBeGreaterThan(0)
  await approve()
  await save.done()
  await expect.poll(() => got.at(-1)).toBe('first=Ada&city=Kyoto&country=Japan&news=on')
})
