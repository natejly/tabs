import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { gotoUrl } from '../stage'

// Right-click menu and DevTools for a Browser tab page. A native menu cannot be screenshotted from automation (screencapture is denied), so the real
// handler is observed through Menu.prototype.popup: the test swaps it for a recorder and then calls the recorded items' click handlers.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
const PAGE = `<!doctype html><title>Menu P</title><body style="margin:0;font:16px sans-serif">
<a id=l href="/linked?k=linked" style="position:fixed;left:10px;top:10px;width:300px;height:40px;display:block">a link</a>
<img id=i src="/i.svg" width=100 height=100 style="position:fixed;left:10px;top:70px">
<p id=p style="position:fixed;left:10px;top:190px;margin:0;width:300px">select this sentence please</p>
<textarea id=t style="position:fixed;left:10px;top:240px;width:300px;height:60px">hello</textarea></body>`
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]
    if (p === '/i.svg') { res.setHeader('content-type', 'image/svg+xml'); return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="red"/></svg>') }
    res.setHeader('content-type', 'text/html'); res.end(p === '/linked' ? '<title>Linked Page</title>linked' : PAGE)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('owner tab: right-click menus per target, Open link in new tab, Inspect and the DevTools shortcut', async ({ page, env }) => {
  test.setTimeout(120_000)
  const B = `http://127.0.0.1:${port}`
  await page.locator('.rail [data-id]').first().click()
  await page.locator('.cs-chat').waitFor()
  await page.keyboard.press(`${MOD}+i`)
  await page.keyboard.press(`${MOD}+t`)
  await page.getByRole('dialog', { name: 'Open' }).getByRole('option', { name: /^New browser page/ }).click()
  await gotoUrl(page, `${B}/?k=owner`)
  await expect.poll(() => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getType() === 'webview' && w.getURL().includes('k=owner')))).toBe(true)
  const tabs = () => page.locator('.bs-tab').count()
  const tabsBefore = await tabs()

  // the real popup is replaced by a recorder (it would otherwise block on a native menu)
  await env.app.evaluate(({ Menu }) => {
    const g = globalThis as any
    g.__menus = []
    const orig = g.__popup ?? (g.__popup = Menu.prototype.popup)
    Menu.prototype.popup = function () { g.__menus.push(this); return undefined as never }
    void orig
  })
  const rightClick = (x: number, y: number) => env.app.evaluate(({ webContents }, [px, py]) => {
    const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('k=owner'))!
    ;(globalThis as any).__menus.length = 0
    wc.sendInputEvent({ type: 'mouseMove', x: px!, y: py! })
    wc.sendInputEvent({ type: 'mouseDown', x: px!, y: py!, button: 'right', clickCount: 1 })
    wc.sendInputEvent({ type: 'mouseUp', x: px!, y: py!, button: 'right', clickCount: 1 })
  }, [x, y])
  const menu = async () => {
    await expect.poll(() => env.app.evaluate(() => (globalThis as any).__menus.length)).toBe(1)
    return env.app.evaluate(() => (globalThis as any).__menus[0].items.map((i: any) => (i.type === 'separator' ? '|' : `${i.label}${i.enabled ? '' : ' (off)'}`)) as string[])
  }
  const inGuest = (code: string) => env.app.evaluate(({ webContents }, c) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('k=owner'))!.executeJavaScript(c, true), code)

  await rightClick(50, 30)
  expect(await menu()).toEqual(['Open link in new tab', 'Copy link address', '|', 'Inspect'])
  await rightClick(50, 100)
  expect(await menu()).toEqual(['Open image in new tab', 'Copy image', 'Copy image address', '|', 'Inspect'])
  await inGuest(`getSelection().selectAllChildren(document.getElementById('p')); 0`)
  await rightClick(60, 200)
  expect((await menu()).slice(0, 2)).toEqual(['Copy', 'Search the web for “select this sentence please”'])
  await inGuest(`getSelection().removeAllRanges(); 0`)
  await rightClick(60, 260)
  const edit = await menu()
  expect(edit).toContain('Paste and match style'); expect(edit).toContain('Select all'); expect(edit.at(-1)).toBe('Inspect')
  expect(edit).not.toContain('Back')
  await rightClick(600, 500)
  expect(await menu()).toEqual(['Back', 'Forward (off)', 'Reload', '|', 'Print…', '|', 'Inspect']) // Back is on: the tab went about:blank to the page

  // Open link in new tab opens another Browser tab
  await rightClick(50, 30)
  await menu()
  await env.app.evaluate(() => { const m = (globalThis as any).__menus[0]; m.items.find((i: any) => i.label === 'Open link in new tab').click() })
  await expect.poll(tabs).toBe(tabsBefore + 1)
  await expect.poll(() => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getType() === 'webview' && w.getURL().includes('k=linked')))).toBe(true)

  // Inspect opens DevTools; the shortcut toggles them
  const dev = () => inGuest('0').then(() => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('k=owner'))!.isDevToolsOpened()))
  expect(await dev()).toBe(false)
  await rightClick(600, 500)
  await menu()
  await env.app.evaluate(() => { (globalThis as any).__menus[0].items.find((i: any) => i.label === 'Inspect').click() })
  await expect.poll(dev).toBe(true)
  const key = () => env.app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('k=owner'))!
    const m: any = process.platform === 'darwin' ? ['meta', 'alt'] : ['control', 'shift']
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'I', modifiers: m }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'I', modifiers: m })
  })
  await key()
  await expect.poll(dev).toBe(false)
  await key()
  await expect.poll(dev).toBe(true)
  await env.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('k=owner'))!.closeDevTools())
  await expect.poll(dev).toBe(false)
})

test('Bot tab: menu has no open-in-tab or search; DevTools coexist with the relay', async ({ page, env }) => {
  test.setTimeout(180_000)
  const B = `http://127.0.0.1:${port}`
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const step = (input: Record<string, unknown>) => ({ tool: 'boathouse_browser', input })
  const before = readFileSync(env.fakeScript, 'utf8')
  try {
    writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'bm-open': { match: 'bm open the page', steps: [step({ action: 'tab_new', url: `${B}/?k=bot` })] }, 'bm-read': { match: 'bm read the page', steps: [step({ action: 'read_page' })] } }))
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
    await run('bm open the page')
    const bot = <T,>(fn: string, arg?: unknown): Promise<T> => env.app.evaluate(async ({ webContents }, [f, x]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('k=bot'))!
      return new Function('wc', 'x', `return (${f})(wc, x)`)(wc, x)
    }, [fn, arg]) as Promise<T>
    await expect.poll(() => bot<boolean>('(wc) => !!wc')).toBe(true)

    await env.app.evaluate(({ Menu }) => { const g = globalThis as any; g.__menus = []; g.__popup ??= Menu.prototype.popup; Menu.prototype.popup = function () { g.__menus.push(this); return undefined as never } })
    // A Bot drives its tab over CDP (the relay's wc.debugger): its right-click and its Alt+Cmd+I must pop nothing on the owner's screen
    // (isFocused() cannot tell the two apart: Bot focus emulation reports guest and window focused, so the relay's wc.debugger.sendCommand stamps Input.*.)
    expect(await env.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('k=bot'))!.isFocused()), 'Bot focus emulation').toBe(true)
    await bot('(wc) => { globalThis.__menus.length = 0; wc.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mousePressed", x: 50, y: 30, button: "right", clickCount: 1 }); wc.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseReleased", x: 50, y: 30, button: "right", clickCount: 1 }) }')
    await bot('(wc) => { for (const t of ["rawKeyDown", "keyUp"]) wc.debugger.sendCommand("Input.dispatchKeyEvent", { type: t, modifiers: process.platform === "darwin" ? 5 : 10, key: "i", code: "KeyI", windowsVirtualKeyCode: 73 }) }')
    await new Promise((r) => setTimeout(r, 2000))
    expect(await env.app.evaluate(() => (globalThis as any).__menus.length), 'a CDP right-click builds no menu').toBe(0)
    expect(await bot<boolean>('(wc) => wc.isDevToolsOpened()'), 'a CDP Alt+Cmd+I opens no DevTools').toBe(false)

    // The owner took over (real input, no Bot command in flight): the menu and the shortcut work.
    await bot('(wc) => { globalThis.__menus.length = 0; for (const t of ["mouseDown", "mouseUp"]) wc.sendInputEvent({ type: t, x: 50, y: 30, button: "right", clickCount: 1 }) }')
    await expect.poll(() => env.app.evaluate(() => (globalThis as any).__menus.length)).toBe(1)
    expect(await env.app.evaluate(() => (globalThis as any).__menus[0].items.map((i: any) => (i.type === 'separator' ? '|' : i.label)))).toEqual(['Copy link address', '|', 'Inspect'])

    // DevTools on a Bot tab (shortcut, then Inspect): they open and stay open, and the relay keeps answering the Bot (its read_page still works)
    const state = () => bot<boolean>('(wc) => wc.isDevToolsOpened()')
    const shortcut = () => bot('(wc) => { wc.focus(); for (const t of ["keyDown", "keyUp"]) wc.sendInputEvent({ type: t, keyCode: "I", modifiers: process.platform === "darwin" ? ["meta", "alt"] : ["control", "shift"] }) }')
    expect(await state()).toBe(false)
    await shortcut()
    await expect.poll(state).toBe(true)
    await new Promise((r) => setTimeout(r, 1500)) // it stays open (the relay used to close it)
    expect(await state()).toBe(true)
    await run('bm read the page')
    expect((await outputs()).at(-1)).toContain('[e1] link "a link"')
    expect(await state()).toBe(true)
    await shortcut()
    await expect.poll(state).toBe(false)
    await bot('(wc) => { globalThis.__menus.length = 0; for (const t of ["mouseDown", "mouseUp"]) wc.sendInputEvent({ type: t, x: 50, y: 30, button: "right", clickCount: 1 }) }')
    await expect.poll(() => env.app.evaluate(() => (globalThis as any).__menus.length)).toBe(1)
    await env.app.evaluate(() => { (globalThis as any).__menus[0].items.find((i: any) => i.label === 'Inspect').click() })
    await expect.poll(state).toBe(true)
    await run('bm read the page')
    expect((await outputs()).at(-1)).toContain('[e1] link "a link"')
    await bot('(wc) => wc.closeDevTools()')
    await expect.poll(state).toBe(false)

    // A Bot page's alert/confirm reaches its CDP client (Page.javascriptDialogOpening) and waits for it. (A native sheet also shows on the owner window meanwhile: checked by hand with System Events, not asserted here.)
    const seen: string[] = []
    for (const pg of env.app.context().pages()) if (pg.url().includes('k=bot')) pg.on('dialog', (d) => { seen.push(d.message()); setTimeout(() => d.accept().catch(() => {}), 1500) })
    const t0 = Date.now()
    expect(await bot<unknown>('(wc) => wc.executeJavaScript("confirm(\'bot confirm\')", true)')).toBe(true)
    expect(Date.now() - t0).toBeGreaterThan(1200)
    expect(seen).toEqual(['bot confirm'])
  } finally { writeFileSync(env.fakeScript, before) }
})
