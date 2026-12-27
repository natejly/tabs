import http from 'node:http'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { gotoUrl } from '../stage'
import { WALL_JS } from '../../../server/src/plugins/boathouse-browser/wall'

// The browser says what it is (pretending to be Chrome is what made Cloudflare's check fail), and a Bot is told about a bot check only when one is really in the way.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const LONG = `<p>${'An ordinary page with plenty to read. '.repeat(30)}</p>`
const frame = (src: string, extra = '') => `<iframe src="${src}" width="304" height="78" ${extra}></iframe>`
const token = 'x'.repeat(40)
const PAGES: Record<string, { html: string; wall: string | null; title?: string }> = {
  plain: { html: LONG, wall: null },
  invisible: { html: LONG + frame('/recaptcha/api2/anchor?size=invisible'), wall: null }, // reCAPTCHA v3: on a large share of sites, asks nothing
  hidden: { html: LONG + `<div style="visibility:hidden">${frame('/recaptcha/api2/bframe?k=1')}</div>`, wall: null }, // the puzzle frame every v2 page keeps ready
  passed: { html: LONG + `<div class="cf-turnstile" style="width:300px;height:65px"><input type="hidden" name="cf-turnstile-response" value="${token}"></div>`, wall: null },
  article: { html: `${LONG}<p>How sites ask you to verify you are human.</p>`, wall: null }, // a page about bot checks is not one
  form: { html: LONG + frame('/recaptcha/api2/anchor?size=normal') + '<textarea name="g-recaptcha-response" hidden></textarea>', wall: 'check' },
  puzzle: { html: LONG + frame('/recaptcha/api2/bframe?k=1'), wall: 'captcha' },
  full: { html: '<p>Verify you are human by completing the action below.</p>', wall: 'captcha' },
  waiting: { html: '<div id="challenge-stage"></div>', wall: 'captcha', title: 'Just a moment...' },
  login: { html: LONG + '<input type="password">' + frame('/recaptcha/api2/anchor?size=normal'), wall: 'login' },
}
let srv: http.Server, port = 0
const agents: Record<string, string> = {}
test.beforeAll(async () => {
  srv = http.createServer((q, r) => {
    const name = q.url!.slice(1).split('?')[0]!, p = PAGES[name]
    r.setHeader('content-type', 'text/html')
    if (!p) return void r.end('')
    agents[name] = String(q.headers['user-agent'])
    r.end(`<!doctype html><title>${p.title ?? name}</title>${p.html}`)
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  port = (srv.address() as { port: number }).port
})
test.afterAll(() => { srv.close() })

const openTab = (page: import('@playwright/test').Page, url: string) => gotoUrl(page, url)

test('pages see the browser\'s real identity, and only a check that is in the way counts as one', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${MOD}+i`)
  await page.keyboard.press(`${MOD}+t`)
  await openTab(page, `http://127.0.0.1:${port}/plain`)
  const guest = async (part: string) => { let id = -1; await expect.poll(async () => (id = await env.app.evaluate(({ webContents }, p: string) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && !w.isDestroyed() && w.getURL().includes(p) && !w.isLoading())?.id ?? -1, part))).toBeGreaterThan(0); return id }
  const id = await guest('/plain')
  const js = (code: string): Promise<any> => env.app.evaluate(({ webContents }, a: { id: number; code: string }) => webContents.fromId(a.id)!.executeJavaScript(a.code), { id, code })
  const ua = await js('navigator.userAgent')
  expect(ua).toMatch(/Chrome\/\d+.* Electron\/\d+/)
  expect(agents.plain).toBe(ua) // the header and the page agree
  for (const [name, p] of Object.entries(PAGES)) {
    await env.app.evaluate(({ webContents }, a: { id: number; url: string }) => webContents.fromId(a.id)!.loadURL(a.url), { id, url: `http://127.0.0.1:${port}/${name}` })
    expect(await js(WALL_JS), name).toBe(p.wall)
  }
  const p = shotPath('fewer-bot-checks', `tab-${info.project.name}.png`); mkdirSync(dirname(p), { recursive: true }); await page.screenshot({ path: p })
})

// The real thing: Cloudflare's own sign-in page runs a check that passes by itself in a browser it trusts. Loads the page and watches; nothing is typed or clicked.
test('Cloudflare\'s check passes by itself in an owner tab', async ({ page, env }) => {
  test.skip(process.env.REAL_SITES !== '1', 'REAL_SITES=1 to run')
  test.setTimeout(90_000)
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${MOD}+i`)
  await page.keyboard.press(`${MOD}+t`)
  await openTab(page, 'https://dash.cloudflare.com/login')
  await expect.poll(() => env.app.evaluate(({ webContents }) => { const w = webContents.getAllWebContents().find((x) => x.getType() === 'webview' && x.getURL().includes('dash.cloudflare.com')); return w ? w.executeJavaScript(`[...document.querySelectorAll('[name=cf-turnstile-response],[name=cf_challenge_response]')].some((i) => i.value.length > 20)`) : false }), { timeout: 45_000 }).toBe(true)
})
