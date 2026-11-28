import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

// The Bot drives its browser (relay -> Electron webview in its own session) while the owner has the Stage's Browser page for that Bot open.
// That page must show the live page the Bot is on, not an empty shell. Local fixture pages only, mocked model.
const SHOTS = process.env.SHOTS_DIR ?? '/Users/natejly/Desktop/personal-agent/qa-shots/bot-browser-live'
const PAGE = (c: string, t: string) => `<!doctype html><title>${t}</title><body style="margin:0;min-height:100vh;background:${c};color:#fff;font:700 64px sans-serif"><h1>${t}</h1>`
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end((req.url ?? '/').startsWith('/two') ? PAGE('#0000ff', 'Second Fixture') : PAGE('#ff0000', 'Live Fixture'))
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('the Browser page shows the live page the Bot is on, updating as it navigates', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${process.env.SHOT_TAG ?? 'after'}-${vp.width > 1000 ? 'large' : 'small'}-${theme}`
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })
  writeFileSync(env.fakeScript, JSON.stringify({
    ...JSON.parse(before),
    'bl-one': { match: 'bl go one', steps: [step({ action: 'navigate', url: `http://127.0.0.1:${port}/` })] },
    'bl-two': { match: 'bl go two', steps: [step({ action: 'navigate', url: `http://127.0.0.1:${port}/two` })] },
  }))
  await page.reload(); await page.locator('.rail').waitFor()
  const run = async (text: string) => {
    await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
    const t0 = Date.now()
    for (;;) {
      for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
      const st = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status
      if (st === 'idle' && Date.now() - t0 > 1500) break
      if (Date.now() - t0 > 60_000) throw new Error('the run did not finish')
      await new Promise((r) => setTimeout(r, 400))
    }
  }
  // The owner opens this Bot's Browser page on the Stage (the "Open the Bot's browser" command), then the Bot starts using its browser.
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 05'); await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('open the bot'); await page.locator('.palette').getByText("Open the Bot's browser").click()
  await expect(page.locator('.bt')).toBeVisible()
  await run('bl go one')
  await expect(page.locator('[data-testid=omnibox] .ab-shown')).toContainText('127.0.0.1', { timeout: 20_000 })

  /** Share of the Browser page's stage that is `rgb`, measured from a real screenshot of that region (what the owner sees). */
  const share = async (rgb: [number, number, number]) => {
    const box = (await page.locator('.bt-stage').last().boundingBox())!
    const png = (await page.screenshot({ clip: { x: box.x + 4, y: box.y + 4, width: Math.max(8, box.width - 8), height: Math.max(8, box.height - 8) } })).toString('base64')
    return page.evaluate(async ([b64, want]) => {
      const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode()
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
      const g = c.getContext('2d')!; g.drawImage(img, 0, 0)
      const d = g.getImageData(0, 0, c.width, c.height).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - want![0]!) < 64 && Math.abs(d[i + 1]! - want![1]!) < 64 && Math.abs(d[i + 2]! - want![2]!) < 64) n++
      return n / (d.length / 4)
    }, [png, rgb] as const)
  }
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${SHOTS}/${tag}-settled.png` })
  await expect.poll(() => share([255, 0, 0]), { timeout: 15_000, message: 'the Bot page (red fixture) is painted in the Browser page' }).toBeGreaterThan(0.5)
  await page.screenshot({ path: `${SHOTS}/${tag}-page-one.png` })
  // Live: the Bot navigates again and the same view follows.
  await run('bl go two')
  await expect.poll(() => share([0, 0, 255]), { timeout: 15_000, message: 'the second page (blue fixture) replaces the first' }).toBeGreaterThan(0.5)
  await page.screenshot({ path: `${SHOTS}/${tag}-page-two.png` })
  // Not view-only any more: the page takes the owner's clicks while the Bot drives (the Bot's acts pause).
  await expect(page.locator('.bw-view')).not.toHaveAttribute('inert', '')
  await page.locator('.bt').getByRole('button', { name: 'Take over' }).first().click()
  await expect(page.locator('.bw-view')).not.toHaveAttribute('inert', '')
  // Take over reveals the page's own tab while the followed view is still up: the webview must stay on its stage (never parked off-screen), showing the live page.
  const onStage = async () => { const v = await page.locator('.bw-view').boundingBox(); if (!v || v.width < 200 || v.height < 100) return false; for (const s of await page.locator('.bt-stage').all()) { const st = await s.boundingBox(); if (st && Math.abs(v.x - st.x) < 3 && Math.abs(v.y - st.y) < 3) return true } return false }
  await expect.poll(onStage, { timeout: 10_000, message: 'the webview sits over the stage after Take over' }).toBe(true)
  await expect.poll(() => share([0, 0, 255]), { timeout: 10_000, message: 'and shows the live page' }).toBeGreaterThan(0.5)
  await page.waitForTimeout(1500) // a late reveal or unmount must not move it
  expect(await onStage()).toBe(true)
  await page.locator('.bt').getByRole('button', { name: 'Give back' }).first().click()
  await expect(page.locator('.bw-view')).not.toHaveAttribute('inert', '')
})

test('with two tabs open the Browser page shows the one the Bot last acted on, not the newest', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${process.env.SHOT_TAG ?? 'after'}-${vp.width > 1000 ? 'large' : 'small'}-${theme}`
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 06').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })
  const put = (extra: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), ...extra }))
  put({ 'bl-a': { match: 'bl tab a', steps: [step({ action: 'tab_new', url: `http://127.0.0.1:${port}/` })] }, 'bl-b': { match: 'bl tab b', steps: [step({ action: 'tab_new', url: `http://127.0.0.1:${port}/two` })] } })
  await page.reload(); await page.locator('.rail').waitFor()
  const run = async (text: string) => {
    await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text })
    const t0 = Date.now()
    for (;;) {
      for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
      const st = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status
      if (st === 'idle' && Date.now() - t0 > 1500) break
      if (Date.now() - t0 > 60_000) throw new Error('the run did not finish')
      await new Promise((r) => setTimeout(r, 400))
    }
  }
  const outputs = async (): Promise<string[]> => ((await call('GET', `/api/agents/${id}/transcript`)).entries as { body: { kind: string; name?: string; output?: string } }[]).filter((e) => e.body.kind === 'tool_call' && e.body.name === 'boathouse_browser').map((e) => e.body.output ?? '')
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 06'); await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('open the bot'); await page.locator('.palette').getByText("Open the Bot's browser").click()
  await expect(page.locator('.bt')).toBeVisible()
  const earlier = (await outputs()).length // Bot 06 is shared: tab results other specs left in its transcript are not this test's two
  await run('bl tab a')
  await run('bl tab b')
  const tabs = (await outputs()).slice(earlier).map((o) => /tabId (t\d+)/.exec(o)?.[1])
  expect(tabs.length).toBe(2)
  const share = async (rgb: [number, number, number]) => {
    const box = (await page.locator('.bt-stage').last().boundingBox())!
    const png = (await page.screenshot({ clip: { x: box.x + 4, y: box.y + 4, width: Math.max(8, box.width - 8), height: Math.max(8, box.height - 8) } })).toString('base64')
    return page.evaluate(async ([b64, want]) => {
      const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode()
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
      const g = c.getContext('2d')!; g.drawImage(img, 0, 0)
      const d = g.getImageData(0, 0, c.width, c.height).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - want![0]!) < 64 && Math.abs(d[i + 1]! - want![1]!) < 64 && Math.abs(d[i + 2]! - want![2]!) < 64) n++
      return n / (d.length / 4)
    }, [png, rgb] as const)
  }
  // The Bot's last tab is the second (blue). Then it acts on the first: that one is shown, though the second is newer.
  await expect.poll(() => share([0, 0, 255]), { timeout: 15_000, message: 'the tab the Bot is on (blue) is shown' }).toBeGreaterThan(0.5)
  put({ 'bl-c': { match: 'bl back to first', steps: [step({ action: 'tab_switch', tabId: tabs[0] })] } })
  await run('bl back to first')
  await expect.poll(() => share([255, 0, 0]), { timeout: 15_000, message: 'the first tab (red), which the Bot last acted on, replaces the newest' }).toBeGreaterThan(0.5)
  await page.screenshot({ path: `${SHOTS}/${tag}-two-tabs-first.png` })
})
