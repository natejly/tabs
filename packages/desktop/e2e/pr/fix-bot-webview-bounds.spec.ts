import { openStagePanel, toggleFull } from '../stage'
import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

// A Bot's page (a <webview> drawn in BotWebHost's layer) must sit exactly on its pane's content rect, and the page inside must be that size, through every layout change.
// Local fixture pages only.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/bot-webview-bounds'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>${p === '/owner' ? 'Owner Fixture' : p === '/two' ? 'Bot Two' : 'Bot Fixture'}</title><body style="margin:0;background:#cfe;border:6px solid #06c;box-sizing:border-box;min-height:100vh;font:20px sans-serif"><h1>${p}</h1>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('Bot page stays on its pane through rail, resize, panel, focus, tab and split changes', async ({ page, env, theme, size: vp }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const tag = process.env.SHOT_TAG ?? 'after'
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${tag}-${vp.width > 1000 ? 'large' : 'small'}-${theme}-${name}.png` })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  writeFileSync(env.fakeScript, JSON.stringify({
    ...script,
    'bw-open': { match: 'bw open the page', steps: [step({ action: 'tab_new', url: `http://127.0.0.1:${port}/` })] },
    'bw-open2': { match: 'bw open page two', steps: [step({ action: 'tab_new', url: `http://127.0.0.1:${port}/two` })] },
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
  await page.locator(`.rail .rail-bot[data-id="${id}"]`).click()
  await page.locator('.cs-chat').waitFor()
  await run('bw open the page')
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await expect(page.locator('.top-rail .bs-tab[data-kind="botweb"]')).toHaveCount(1, { timeout: 20_000 }) // the Bot's one page (Chat only shows no tab count)
  const tab = (t: string) => page.locator('.top-rail .bs-tab', { hasText: t }).locator('[role="tab"], .bs-body').first()
  await tab('Bot Fixture').click()
  await expect(page.locator('.bw-view')).toBeVisible()

  /** Every shown Bot page: the webview box vs its slot (the .bt-stage of the shown item), and the guest page's own viewport vs that box. */
  const measure = () => page.evaluate(async () => {
    const out: { key: string; view: number[]; slot: number[]; guest: number[]; dpr: number }[] = []
    for (const v of Array.from(document.querySelectorAll<HTMLElement & { executeJavaScript(c: string): Promise<number[]> }>('webview.bw-view'))) {
      const r = v.getBoundingClientRect()
      if (v.style.opacity === '0' || !(r.width > 0)) continue // parked: full size, invisible
      const slot = document.querySelector<HTMLElement>(`.stage-item[data-tab="botweb:${v.dataset.key}"]:not(.kept) .bt-stage`) // each page against its own pane (two when split)
      const s = slot?.getBoundingClientRect()
      let guest: number[] = []
      try { guest = await v.executeJavaScript('[innerWidth, innerHeight]') } catch { /* not ready */ }
      out.push({ key: v.dataset.key ?? '', view: [r.left, r.top, r.width, r.height].map(Math.round), slot: s ? [s.left, s.top, s.width, s.height].map(Math.round) : [], guest, dpr: devicePixelRatio })
    }
    return out
  })
  /** The page is on its pane: within 2px on each edge, and the guest viewport is the box. */
  const exact = async (label: string) => {
    let last = ''
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(100)
      const ms = (await measure()).filter((m) => m.slot.length)
      last = JSON.stringify(ms)
      if (ms.length && ms.every((m) => m.view.every((v, j) => Math.abs(v - m.slot[j]!) <= 2) && Math.abs(m.guest[0]! - m.view[2]!) <= 2 && Math.abs(m.guest[1]! - m.view[3]!) <= 2)) return
    }
    await shot(`FAIL-${label.replace(/\W+/g, '-')}`)
    throw new Error(`${label}: ${last}`)
  }
  await exact('initial')
  await shot('initial')

  // Bot rail: hide (⌘\) and show; wide <-> icons (⌘B).
  await page.keyboard.press('ControlOrMeta+\\'); await exact('rail hidden'); await shot('rail-hidden')
  await page.keyboard.press('ControlOrMeta+\\'); await exact('rail shown')
  await page.keyboard.press('ControlOrMeta+Backslash'); await exact('rail icons')
  await page.keyboard.press('ControlOrMeta+Backslash'); await exact('rail hidden by B')
  await page.keyboard.press('ControlOrMeta+Backslash'); await exact('rail wide')

  // Window size.
  const resize = (w: number, h: number) => env.app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && !x.webContents.getURL().includes("quick")); win?.setSize(w!, h!) }, [w, h])
  await resize(vp.width - 120, vp.height - 80); await exact('window smaller'); await shot('window-smaller')
  await resize(vp.width, vp.height); await exact('window restored')

  const win = (fn: string) => env.app.evaluate(({ BrowserWindow }, f) => { const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && !x.webContents.getURL().includes("quick")) as any; return new Function('w', f)(w) }, fn)
  await resize(vp.width + 200, vp.height + 100); await exact('window larger'); await shot('window-larger')
  await win('w.setFullScreen(true)'); await page.waitForTimeout(2500); await exact('os full screen'); await shot('os-fullscreen')
  await win('w.setFullScreen(false)'); await page.waitForTimeout(2500); await exact('os full screen off')
  await resize(vp.width, vp.height); await exact('window restored 2')
  await win('w.minimize()'); await page.waitForTimeout(800); await resize(vp.width + 160, vp.height + 60); await win('w.restore()'); await page.waitForTimeout(800); await exact('resized while minimized')
  await resize(vp.width, vp.height); await exact('window restored 3')

  // Stage panel (⌘I) hide and show; the divider.
  await page.keyboard.press('ControlOrMeta+i'); await exact('stage hidden').catch(() => {}) // hidden: nothing shown to measure
  await page.keyboard.press('ControlOrMeta+i'); await exact('stage back')
  const div = page.locator('.cs-body > .stage-divider')
  if (await div.count()) { await div.focus(); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await exact('divider'); await page.keyboard.press('ArrowRight'); await exact('divider back') }

  // Another item and back (a panel), then another Bot page and back.
  await openStagePanel(page, 'Details') // ⌘⇧I: the pill's name opens the chat in Full and a narrow window
  await expect(page.locator('.stage-item[data-kind="pane"]:not(.kept)')).toBeVisible()
  await tab('Bot Fixture').click(); await exact('back from panel')
  await run('bw open page two')
  await expect(page.getByTestId('pages-chip')).toContainText('2 pages', { timeout: 20_000 })
  await tab('Bot Two').click(); await exact('page two')
  await tab('Bot Fixture').click(); await exact('page one again')

  // Something scrolls the layer (a focus or scrollIntoView on the page's element, DOM.focus from the Bot): the page must not move with it.
  const layerScroll = () => page.evaluate(() => { const l = document.querySelector<HTMLElement>('.bw-layer')!; return [l.scrollLeft, l.scrollTop, l.scrollWidth - l.clientWidth, l.scrollHeight - l.clientHeight] })
  await page.evaluate(() => { const l = document.querySelector<HTMLElement>('.bw-layer')!; l.scrollLeft = 129; l.scrollTop = 40; Array.from(document.querySelectorAll<HTMLElement>('webview.bw-view')).forEach((v) => v.focus()) })
  expect((await layerScroll()).slice(0, 2), 'the layer cannot be scrolled').toEqual([0, 0])
  await exact('layer scrolled'); await shot('layer-scrolled')

  // Split: two items side by side (open page two beside via Shift on its chip).
  await tab('Bot Two').click({ modifiers: ['ControlOrMeta'] }) // ⌘-click opens beside: two panes, each with a pane header above its page
  await exact('split'); await shot('split')

  // Focus page (Stage fills the window).
  await toggleFull(page); await exact('focus page'); await shot('focus-page')
  await toggleFull(page); await exact('focus page off')
})
