import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, expect } from '../fixtures'
import { gotoUrl } from '../stage'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>P</title><body style="margin:0;font:20px sans-serif"><input id="a" style="width:300px;height:40px"><div id="big" style="height:3000px">x</div>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
test.use({ keys: false })
test('probe', async ({ page, env }) => {
  test.setTimeout(120_000)
  await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, `http://127.0.0.1:${port}/`)
  await expect.poll(() => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('127.0.0.1'))?.id ?? null), { timeout: 20_000 }).not.toBeNull()
  const id = await env.app.evaluate(({ webContents }) => { const w = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('127.0.0.1'))!
    const log: string[] = ((globalThis as any).__log = [])
    w.on('input-event', (_e, ev: any) => log.push('ie:' + ev.type + (ev.x !== undefined ? `@${ev.x},${ev.y}` : '') + (ev.keyCode ? ':' + ev.keyCode : '') + ' ' + JSON.stringify(ev).slice(0, 200)))
    w.on('before-input-event', (_e, i: any) => log.push('bie:' + i.type + ':' + i.key + ' ' + JSON.stringify(i).slice(0,200)))
    return w.id })
  const dump = async (n: string) => { const l = await env.app.evaluate(() => { const l = (globalThis as any).__log as string[]; return l.splice(0) }); console.log('== ' + n + '\n' + l.join('\n')) }
  const rect = await page.evaluate(() => { const r = document.querySelector('webview')!.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })
  console.log('rect', JSON.stringify(rect))
  // CDP dispatch
  const cdp = (m: string, p: object) => env.app.evaluate(async ({ webContents }, [i, m, p]) => { const w = webContents.fromId(i as number)!; if (!w.debugger.isAttached()) w.debugger.attach('1.3'); return w.debugger.sendCommand(m as string, p as object) }, [id, m, p] as const)
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 50, y: 20 })
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 50, y: 20, button: 'left', clickCount: 1 })
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 50, y: 20, button: 'left', clickCount: 1 })
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', text: 'a', code: 'KeyA' })
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA' })
  await cdp('Input.insertText', { text: 'zz' })
  await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 50, y: 100, deltaX: 0, deltaY: 100 })
  await page.waitForTimeout(500)
  await dump('CDP')
  // real owner
  await page.mouse.move(rect.x + 60, rect.y + 20)
  await page.mouse.click(rect.x + 60, rect.y + 20)
  await page.keyboard.type('b')
  await page.mouse.wheel(0, 120)
  await page.waitForTimeout(500)
  await dump('OWNER(playwright host)')
  // page script
  await env.app.evaluate(({ webContents }, i) => webContents.fromId(i as number)!.executeJavaScript(`document.querySelector('#a').click(); document.querySelector('#a').dispatchEvent(new MouseEvent('mousedown',{bubbles:true})); document.dispatchEvent(new KeyboardEvent('keydown',{key:'x'}))`), id)
  await page.waitForTimeout(300)
  await dump('PAGE SCRIPT')
})
