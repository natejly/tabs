import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '../fixtures'
import { gotoUrl } from '../stage'

// App shortcuts work whatever has focus (a page, a Bot's page, a canvas iframe), and the Show sidebar button, the Bot pill and the traffic lights share the top rail's centreline.
// Local fixture pages only. Keys go through webContents.sendInputEvent: the same before-input-event path a real keystroke takes (a real OS key is not available from automation).
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/global-shortcuts'
const TSX = `import { Section, Checkbox } from 'boathouse/canvas'\nexport default function Canvas() {\n  return (<Section id="s1" title="Keys"><Checkbox id="c1" label="Focus here" /></Section>)\n}\n`
const RECORD = `window.__k = []; addEventListener('keydown', (e) => window.__k.push((e.metaKey ? 'meta+' : '') + (e.ctrlKey ? 'ctrl+' : '') + (e.shiftKey ? 'shift+' : '') + e.key.toLowerCase()), true)`

let srv: Server, base = ''
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>${p === '/bot' ? 'Bot Keys' : 'Owner Keys'}</title><body style="margin:0;font:20px sans-serif"><input id="t" value="select me" style="width:80%;height:60px;margin:20px"><script>${RECORD}</script>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

type Key = { code: string; mods?: ('meta' | 'shift' | 'alt')[] } // `meta` is the command key: Control off the Mac
const helpers = (env: { app: import('@playwright/test').ElectronApplication }) => {
  const guest = (needle: string) => env.app.evaluate(({ webContents }, n: string) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(n))?.id ?? -1, needle)
  const mainId = () => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'window' && !w.getURL().includes('#/quick') && /index\.html|localhost|file:/.test(w.getURL()))!.id)
  const press = (id: number, k: Key, focus = true) => env.app.evaluate(({ webContents }, a: { id: number; k: Key; focus: boolean }) => {
    const wc = webContents.fromId(a.id)!
    const modifiers = a.k.mods?.map((m) => (m === 'meta' && process.platform !== 'darwin' ? 'control' : m)) ?? []
    if (a.focus) wc.focus() // not for an iframe: wc.focus() would move the DOM focus out of it
    wc.sendInputEvent({ type: 'keyDown', keyCode: a.k.code, modifiers } as never)
    wc.sendInputEvent({ type: 'keyUp', keyCode: a.k.code, modifiers } as never)
  }, { id, k, focus })
  const seen = (id: number): Promise<string[]> => env.app.evaluate(async ({ webContents }, i: number) => JSON.parse(await webContents.fromId(i)!.executeJavaScript('JSON.stringify(window.__k || [])')), id)
  return { guest, mainId, press, seen }
}
const cmd = process.platform === 'darwin' ? 'meta+' : 'ctrl+'

test('⌘B and the app\'s shortcuts work with an owner web page focused; the page never gets them; ⌘C/⌘A stay with the page', async ({ page, env }) => {
  const { guest, press, seen } = helpers(env)
  const html = page.locator('html')
  await page.locator('.rail').waitFor()
  await page.keyboard.press('ControlOrMeta+t')
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') }
  await gotoUrl(page, `${base}/`)
  await expect(page.locator('.bs-tab', { hasText: 'Owner Keys' }).first()).toBeVisible()
  await expect.poll(() => guest(`${base}/`)).toBeGreaterThan(-1)
  const id = await guest(`${base}/`)
  await expect.poll(() => env.app.evaluate(({ webContents }, i) => webContents.fromId(i)!.executeJavaScript('window.__k !== undefined'), id)).toBe(true)

  // ⌘B: toggle the sidebar from the page (the owner's call over the page's bold)
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  await press(id, { code: 'b', mods: ['meta'] })
  await expect(html).toHaveAttribute('data-rail-hidden', /.*/)
  await press(id, { code: 'b', mods: ['meta'] })
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  // ⌘\ hides and shows it too
  await press(id, { code: '\\', mods: ['meta'] })
  await expect(html).toHaveAttribute('data-rail-hidden', /.*/)
  await press(id, { code: '\\', mods: ['meta'] })
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  // ⌘⇧T: Dev mode on, off
  const dev0 = await html.evaluate((h) => h.hasAttribute('data-dev'))
  await press(id, { code: 'd', mods: ['meta', 'shift', 'alt'] })
  await expect.poll(() => html.evaluate((h) => h.hasAttribute('data-dev'))).toBe(!dev0)
  await press(id, { code: 'd', mods: ['meta', 'shift', 'alt'] })
  await expect.poll(() => html.evaluate((h) => h.hasAttribute('data-dev'))).toBe(dev0)
  // ⌘L: the address pill takes focus
  await press(id, { code: 'l', mods: ['meta'] })
  await expect(page.locator('.stage-item[data-kind="web"]:not(.kept)').getByTestId('omnibox').getByRole('textbox')).toBeFocused()
  await page.keyboard.press('Escape')
  // ⌘N: the Open box
  await press(id, { code: 'k', mods: ['meta'] })
  await expect(page.locator('.palette')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.palette')).toHaveCount(0)

  // not one of those keys reached the page
  expect((await seen(id)).filter((k) => k.startsWith(cmd))).toEqual([])

  // editing keys stay with the page: it receives ⌘A and ⌘C (the app did nothing) and its field's text is selected by ⌘A
  const railBefore = await html.evaluate((h) => h.hasAttribute('data-rail-hidden'))
  await env.app.evaluate(({ webContents }, i) => webContents.fromId(i)!.executeJavaScript('document.getElementById("t").focus()'), id)
  await press(id, { code: 'a', mods: ['meta'] })
  await press(id, { code: 'c', mods: ['meta'] })
  await expect.poll(() => seen(id)).toEqual(expect.arrayContaining([`${cmd}a`, `${cmd}c`]))
  expect(await html.evaluate((h) => h.hasAttribute('data-rail-hidden'))).toBe(railBefore)
  await expect(page.locator('.palette')).toHaveCount(0)
  // (⌘A's select-all itself needs the OS menu, which synthetic input does not reach: delivery is what proves the app left it alone)

  // ⌘,: Settings, from the page (last: it leaves the Stage)
  await press(id, { code: ',', mods: ['meta'] })
  await expect(page.getByRole('tab', { name: 'General' })).toBeVisible()
})

test('⌘B works from a Bot\'s browser tab and from a canvas iframe', async ({ page, env }) => {
  test.setTimeout(180_000)
  const { guest, mainId, press, seen } = helpers(env)
  const html = page.locator('html')
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  writeFileSync(env.fakeScript, JSON.stringify({
    ...script,
    'gs-open': { match: 'gs open the page', steps: [{ tool: 'boathouse_browser', input: { action: 'tab_new', url: `${base}/bot` } }] },
    'gs-canvas': { match: 'gs make the canvas', tool: 'canvas_create', input: { title: 'Keys canvas', tsx: TSX } },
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

  // a Bot's browser tab (its own session, drawn in BotWebHost's layer)
  await run('gs open the page')
  await expect(page.getByTestId('pages-chip')).toContainText('1 tab', { timeout: 20_000 }) // Chat only counts the Bot's tabs (#1238)
  await expect.poll(() => guest(`${base}/bot`), { timeout: 20_000 }).toBeGreaterThan(-1)
  const bid = await guest(`${base}/bot`)
  await expect.poll(() => env.app.evaluate(({ webContents }, i) => webContents.fromId(i)!.executeJavaScript('window.__k !== undefined'), bid)).toBe(true)
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  await press(bid, { code: 'b', mods: ['meta'] })
  await expect(html).toHaveAttribute('data-rail-hidden', /.*/)
  await press(bid, { code: 'b', mods: ['meta'] })
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  await press(bid, { code: 'k', mods: ['meta'] })
  await expect(page.locator('.palette')).toBeVisible()
  await page.keyboard.press('Escape')
  expect((await seen(bid)).filter((k) => k.startsWith(cmd))).toEqual([])
  // ⌘R is the owner tab's: a Bot's tab keeps it
  await press(bid, { code: 'r', mods: ['meta'] })
  await expect.poll(() => seen(bid)).toContain(`${cmd}r`)

  // a canvas card's iframe: its keys never reached the app's listeners, and it is sandboxed (nothing in it can listen for us)
  await run('gs make the canvas')
  const card = page.locator('.transcript .canvas-card:has(iframe)').first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  const frame = page.frames().find((f) => f.url().startsWith('canvas://'))!
  await frame.evaluate(RECORD)
  await card.locator('iframe').click({ position: { x: 30, y: 30 } })
  const main = await mainId()
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME')
  await press(main, { code: 'b', mods: ['meta'] }, false)
  await expect(html).toHaveAttribute('data-rail-hidden', /.*/)
  await card.locator('iframe').click({ position: { x: 30, y: 30 } }) // the sidebar change moved the card
  await press(main, { code: 'b', mods: ['meta'] }, false)
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  expect(await frame.evaluate(() => (window as unknown as { __k: string[] }).__k.filter((k) => /^(meta|ctrl)\+b$/.test(k)))).toEqual([])
  // an editing key in the frame stays there: main's listener (ours ran first) left it unprevented, so it goes on to the frame. (Synthetic input does not reach a cross-process frame, so its own log can't show it.)
  await env.app.evaluate(({ webContents }, i) => { (globalThis as any).__bi = []; webContents.fromId(i)!.on('before-input-event', (e, inp) => { if (inp.type === 'keyDown') (globalThis as any).__bi.push([inp.key.toLowerCase(), e.defaultPrevented]) }) }, main)
  await card.locator('iframe').click({ position: { x: 30, y: 30 } })
  await press(main, { code: 'a', mods: ['meta'] }, false)
  await press(main, { code: 'b', mods: ['meta'] }, false)
  await expect.poll(() => env.app.evaluate(() => (globalThis as any).__bi)).toEqual([['a', false], ['b', true]])
  await press(main, { code: 'b', mods: ['meta'] }, false) // put the sidebar back
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  // focus back in the app: ⌘B is the app's own again (not replayed, not doubled)
  await page.locator('.composer textarea').click()
  await press(main, { code: '\\', mods: ['meta'] }, false)
  await expect(html).toHaveAttribute('data-rail-hidden', /.*/)
  await press(main, { code: '\\', mods: ['meta'] }, false)
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
})

test('the Show sidebar button, the Bot pill and the traffic lights share the top rail\'s centreline', async ({ page, theme, size: vp }) => {
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${vp.width > 1000 ? 'large' : 'small'}-${theme}`
  const html = page.locator('html')
  const centre = async (sel: string) => { const b = (await page.locator(sel).first().boundingBox())!; return b.y + b.height / 2 }
  const corner = (n: string) => page.screenshot({ path: `${SHOTS}/after-${tag}-${n}.png`, clip: { x: 0, y: 0, width: 420, height: 120 } })
  await page.evaluate(() => { localStorage.removeItem('boathouse.railHidden') }); await page.reload()
  await page.locator('.rail').waitFor()
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)

  // sidebar shown: the pill is on the rail centreline; the sidebar's content starts directly under the one window row (lights centred on it)
  const railC = await centre('.top-rail'), pillC = await centre('.top-rail .chat-id')
  expect(Math.abs(pillC - railC)).toBeLessThanOrEqual(1)
  if (process.platform === 'darwin') {
    const firstTile = (await page.locator('.rail .rail-tile, .rail .rail-bot, .rail button').first().boundingBox())!
    expect(firstTile.y).toBeGreaterThanOrEqual(railC + 20 - 1) // the row's bottom edge
  }
  await corner('shown')

  // sidebar hidden, Stage on or off (chat only), and OS full screen (no lights)
  await page.locator('body').click({ position: { x: 5, y: 5 } }); await page.keyboard.press('ControlOrMeta+Backslash')
  await expect(html).toHaveAttribute('data-rail-hidden', /.*/)
  const btn = page.getByRole('button', { name: /^Show sidebar/ })
  await expect(btn).toBeVisible()
  await page.waitForTimeout(400)
  const aligned = async (what: string) => {
    const b = await centre('.rail-reveal'), p = await centre('.top-rail .chat-id'), r = await centre('.top-rail')
    console.log(`ALIGN ${tag} ${what}: button ${b} pill ${p} rail ${r}`)
    expect(Math.abs(b - p), `${what}: button vs pill`).toBeLessThanOrEqual(1)
    expect(Math.abs(b - r), `${what}: button vs rail`).toBeLessThanOrEqual(1)
  }
  await aligned('hidden')
  await corner('hidden')
  const stage = page.locator('.chat-stage')
  const on = (await stage.getAttribute('data-stage')) === 'on'
  await page.keyboard.press(on ? 'ControlOrMeta+u' : 'ControlOrMeta+i')
  await expect(stage).toHaveAttribute('data-stage', on ? /^(?!on$)/ : 'on')
  await page.waitForTimeout(400)
  await aligned(on ? 'chat only' : 'stage on')
  await html.evaluate((h) => h.setAttribute('data-fs', '')) // what railHidden.ts sets in OS full screen
  await aligned('full screen')
  await html.evaluate((h) => h.removeAttribute('data-fs'))
  await btn.click()
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
})
