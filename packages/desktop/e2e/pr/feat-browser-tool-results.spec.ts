import { createServer, type Server } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

// What the Bot's browser tool answers with in the app (relay to real tabs): what an action changed, the read-back of typed text, hidden file inputs and failures, on a Bot's own tab and on a handed owner tab. Local page, scripted model.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.use({ keys: false })
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    if (p === '/broken') { res.statusCode = 500; return void res.end('no') }
    if (p === '/slow') return void setTimeout(() => res.end('Saved after a while'), 900)
    res.setHeader('content-type', 'text/html')
    if (p === '/keys') return void res.end('<!doctype html><title>Keys</title><label>Note <input id="a"></label><script>window.seen=[];addEventListener("keydown",e=>{if(e.key.length===1)seen.push((e.ctrlKey?"c+":"")+(e.metaKey?"m+":"")+e.key)})</script>')
    res.end(`<!doctype html><title>Results ${p}</title><h1>Results</h1><label>Name <input id="n"></label>
<button onclick="fetch('/slow').then(r=>r.text()).then(t=>out.textContent=t)">Submit</button><p id="out"></p>
<button onclick="fetch('/broken?key=sekrit')">Break</button><input type="file" aria-label="Resume" style="display:none">`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

type Env = { url: string; token: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })
const put = (env: Env, extra: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...extra }))
const guestOf = (env: Env, part: string) => env.app.evaluate(({ webContents }, p) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(p))?.id ?? null, part)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const ref = (text: string, what: string) => { const m = new RegExp(`\\[(e\\d+)\\] ${what}`).exec(text); expect(m, `${what} in ${text}`).toBeTruthy(); return m![1]! }
const snap = '$snapshotId'

async function bot(page: Page, env: Env) {
  const call = async (m: string, p: string, body?: unknown): Promise<any> => {
    const r = await fetch(env.url + p, { method: m, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`)
    return r.json()
  }
  { const cur = await call('GET', '/api/settings'); await call('PUT', '/api/settings', { ...cur, loop: { ...cur.loop, toolSearch: 'off' } }) } // the scripted model calls the tool directly
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  const auto = setInterval(() => { void call('GET', '/api/approvals').then((l: { approvalId: string; actionHash: string }[]) => l.forEach((a) => call('POST', `/api/approvals/${a.approvalId}/resolve`, { resolution: 'allow-once', actionHash: a.actionHash }).catch(() => {}))).catch(() => {}) }, 400)
  const outputs = async (): Promise<string[]> => ((await call('GET', `/api/agents/${id}/transcript?limit=2000`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '').filter(Boolean)
  const run = async (text: string, steps: unknown[]) => {
    put(env, { [text]: { match: text, steps } })
    const n = (await outputs()).length
    await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
    for (let i = 0; i < 300; i++) { await sleep(400); if (i > 3 && (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status === 'idle') break }
    await sleep(800)
    return (await outputs()).slice(n)
  }
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${id}"]`).first().click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  return { id, run, stop: () => { clearInterval(auto); void call('POST', '/api/interrupt', { agentId: id }).catch(() => {}) } }
}

test('a Bot tab: actions answer with what changed, after waiting for the page', async ({ page, env }) => {
  test.setTimeout(300_000)
  const b = await bot(page, env)
  try {
    const read = (await b.run('res open', [step({ action: 'tab_new', url: `http://127.0.0.1:${port}/own` }), step({ action: 'read_page' })])).at(-1)!
    // The click comes first on purpose: a tab in the app that was never clicked takes no typed text (so before this change too; the read-back now says so).
    const o = await b.run('res go', [step({ action: 'read_page' }), step({ action: 'click', snapshotId: snap, ref: ref(read, 'textbox "Name"') }), step({ action: 'type', snapshotId: snap, ref: ref(read, 'textbox "Name"'), text: 'Ada' }), step({ action: 'click', snapshotId: snap, ref: ref(read, 'button "Submit"') }), step({ action: 'click', snapshotId: snap, ref: ref(read, 'button "Break"') }), step({ action: 'console' })])
    ref(o[0]!, 'file input "Resume"')
    expect(o[2]).toMatch(/Typed 3 characters into .* The field matches\./)
    expect(o[3]).toMatch(/\+ text "Saved after a while"/)
    expect(o[4]).toMatch(/Request failed: .*\/broken returned 500/)
    expect(o[4]).not.toContain('sekrit')
    expect(o[5], 'attaching a failure to the action did not drain the console').toMatch(/\/broken returned 500/)
  } finally { b.stop() }
})

test('a handed owner tab: the same answers, from the page alone', async ({ page, env }) => {
  test.setTimeout(300_000)
  const b = await bot(page, env)
  try {
    await page.keyboard.press(`${MOD}+t`)
    const nt = page.getByTestId('newtab').getByRole('combobox')
    await nt.waitFor({ timeout: 5000 })
    const mine = `http://127.0.0.1:${port}/mine`
    await nt.fill(mine); await nt.press('Delete'); await nt.press('Enter')
    await expect.poll(() => guestOf(env, '/mine'), { timeout: 20_000 }).not.toBeNull()
    const g = (await guestOf(env, '/mine'))!
    await page.evaluate(([bot, guest]) => window.desktop.botweb!.handTab(bot as string, guest as number), [b.id, g] as const)
    await expect(page.locator('.wtb-drive')).toContainText('is driving')
    const take = step({ action: 'take_owner_tab', tabId: `o${g}` })
    const read = (await b.run('res hand read', [take, step({ action: 'read_page' })])).at(-1)!
    expect(read, 'upload is not offered on the owner\'s tab').not.toContain('file input')
    const o = await b.run('res hand go', [take, step({ action: 'read_page' }), step({ action: 'click', snapshotId: snap, ref: ref(read, 'button "Submit"') }), step({ action: 'click', snapshotId: snap, ref: ref(read, 'button "Break"') })])
    expect(o[2]).toMatch(/\+ text "Saved after a while"/)
    expect(o[3]).toMatch(/Request failed: 500 .*\/broken/)
    expect(o[3]).not.toContain('sekrit')
  } finally { b.stop() }
})

test("a Bot's keys never paste or copy the owner's clipboard, and never run the app's own shortcuts", async ({ page, env }) => {
  test.setTimeout(300_000)
  const MARK = 'clip-marker-owner-copied'
  const prev = await env.app.evaluate(({ clipboard }) => clipboard.readText())
  await env.app.evaluate(({ clipboard }, m) => clipboard.writeText(m), MARK)
  const b = await bot(page, env)
  try {
    const read = (await b.run('res keys open', [step({ action: 'tab_new', url: `http://127.0.0.1:${port}/keys` }), step({ action: 'read_page' })])).at(-1)!
    const note = ref(read, 'textbox "Note"'), key = (keys: string) => step({ action: 'key', keys })
    const g = (await guestOf(env, '/keys'))!
    const inPage = <T,>(code: string) => env.app.evaluate(({ webContents }, [id, c]) => webContents.fromId(id as number)!.executeJavaScript(c as string), [g, code] as const) as Promise<T>
    await page.keyboard.press(`${MOD}+i`) // the side panel, so the Bot's tab is on screen with the keyboard in it
    await page.locator('.bs-tab[data-kind="botweb"] .bs-body').first().click()
    const tabs = await page.locator('.bs-tab').count()
    const o = await b.run('res keys go', [step({ action: 'read_page' }), step({ action: 'click', snapshotId: snap, ref: note }), ...['ctrl+v', 'meta+v', 'ctrl+shift+v', 'shift+Insert'].map(key)])
    expect(JSON.stringify(o)).not.toContain(MARK)
    expect(await inPage('a.value'), 'nothing was pasted').toBe('')
    await b.run('res keys copy', [key('shift+a'), key('ctrl+a'), key('ctrl+c'), key('ctrl+x'), key('shift+Delete')])
    expect(await inPage('a.value')).toBe('A')
    expect(await env.app.evaluate(({ clipboard }) => clipboard.readText()), 'copy and cut left the clipboard alone').toBe(MARK)
    expect(await inPage<string[]>('seen'), 'the page itself still saw the keys').toEqual(expect.arrayContaining(['c+v', 'c+c']))
    await b.run('res keys app', [key(`${MOD === 'Meta' ? 'meta' : 'ctrl'}+t`), key(`${MOD === 'Meta' ? 'meta' : 'ctrl'}+w`), key(`${MOD === 'Meta' ? 'meta' : 'ctrl'}+=`)])
    expect(await inPage<string[]>('seen'), 'the app did not take them').toEqual(expect.arrayContaining([MOD === 'Meta' ? 'm+t' : 'c+t', MOD === 'Meta' ? 'm+w' : 'c+w']))
    expect(await page.locator('.bs-tab').count(), 'no tab opened or closed').toBe(tabs)
    expect(await env.app.evaluate(({ webContents }, id) => webContents.fromId(id)!.getZoomLevel(), g), 'the zoom is the owner\'s').toBe(0)
  } finally {
    b.stop()
    await env.app.evaluate(({ clipboard }, t) => clipboard.writeText(t), prev)
  }
})
