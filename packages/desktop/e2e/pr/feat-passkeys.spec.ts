import http from 'node:http'
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { shotPath } from '../shot'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

/** Passkeys Tabs keeps itself, against a small site of our own that checks every signature the way a real one does. No account, no real site, no keyring secret. */
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const users = new Map<string, { id: string; key: Buffer }>()
let challenge = '', port = 0, srv: http.Server
const u8 = (s: string) => Buffer.from(s, 'base64url')
const PAGE = `<title>Passkey site</title><body style="font:16px sans-serif;padding:24px"><h1>Passkey site</h1><button id="add">Add a passkey</button> <button id="in">Sign in</button><p id="out"></p><script>
const d=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));const out=t=>document.querySelector('#out').textContent=t;const ch=async()=>d(await (await fetch('/challenge')).text())
const send=async(p,c)=>out(await (await fetch(p,{method:'POST',body:JSON.stringify(c)})).text())
document.querySelector('#add').onclick=async()=>{out('...');try{const c=await navigator.credentials.create({publicKey:{rp:{name:'Site'},user:{id:new TextEncoder().encode('ann-1'),name:'ann@example.test',displayName:'Ann'},challenge:await ch(),pubKeyCredParams:[{type:'public-key',alg:-7}],excludeCredentials:window.exclude||[],authenticatorSelection:{residentKey:'required',userVerification:'required'}}});out('made '+(c instanceof PublicKeyCredential)+(c.response instanceof AuthenticatorAttestationResponse));await send('/register',c)}catch(e){out(e.name)}}
document.querySelector('#in').onclick=async()=>{out('...');try{await send('/login',await navigator.credentials.get({publicKey:{challenge:await ch(),userVerification:'required'}}))}catch(e){out(e.name)}}
</script>`
test.beforeAll(async () => {
  srv = http.createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]
    if (p === '/challenge') { challenge = randomBytes(32).toString('base64url'); return res.end(challenge) }
    if (req.method !== 'POST') { res.setHeader('content-type', 'text/html'); return res.end(p === '/framed' ? `<body><iframe style="width:600px;height:200px" src="http://localhost:${port}/" allow="publickey-credentials-get *; publickey-credentials-create *"></iframe>` : PAGE) }
    let body = ''
    req.on('data', (c) => (body += c)).on('end', () => {
      const c = JSON.parse(body) as { id: string; response: Record<string, string> }
      const cd = u8(c.response.clientDataJSON!), said = JSON.parse(cd.toString()) as { type: string; challenge: string; origin: string }
      const ad = u8(c.response.authenticatorData!)
      const right = said.challenge === challenge && said.origin === `http://localhost:${port}` && ad.subarray(0, 32).equals(createHash('sha256').update('localhost').digest()) && (ad[32]! & 5) === 5
      if (p === '/register') { if (right && said.type === 'webauthn.create') users.set(c.id, { id: c.id, key: u8(c.response.publicKey!) }); return res.end(right ? 'registered' : 'bad') }
      const u = users.get(c.id)
      const ok = right && said.type === 'webauthn.get' && !!u && verify('sha256', Buffer.concat([ad, createHash('sha256').update(cd).digest()]), createPublicKey({ key: u.key, format: 'der', type: 'spki' }), u8(c.response.signature!))
      res.end(ok ? `welcome ${u8(c.response.userHandle!).toString()}` : 'refused')
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('a site saves a passkey in Tabs and signs in with it; a wrong PIN, a frame, a hidden tab and a Bot get nothing', async ({ page, env }) => {
  test.setTimeout(120_000)
  test.skip(process.platform === 'darwin', 'Touch ID needs a finger') // the PIN path is the one a test can walk
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  const f = page.getByTestId('newtab').getByRole('combobox').first(); await f.fill(`http://localhost:${port}/`); await f.press('Enter')
  await expect(page.locator('.web-view')).toBeVisible()
  const read = (js: string) => env.app.evaluate(({ webContents }, c) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.executeJavaScript(c, true), js)
  const go = (u: string) => env.app.evaluate(({ webContents }, x) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.loadURL(x), u)
  const out = () => read(`document.querySelector('#out').textContent`)
  const press = (id: string) => read(`document.querySelector('#${id}').click()`)
  await expect.poll(() => read(`!!document.querySelector('#add')`)).toBe(true)
  const ask = page.getByRole('dialog')

  // 1. Save one: the site asks, the owner sets a PIN, the site checks the new key
  await press('add')
  await expect(ask).toContainText('Save a passkey for localhost?')
  await expect(ask).toContainText('ann@example.test')
  await ask.getByLabel('New PIN').fill('123456'); await ask.getByLabel('PIN again').fill('123456')
  await ask.getByRole('button', { name: 'Save passkey' }).click()
  await expect(ask).toContainText('harder to guess')
  await ask.getByLabel('New PIN').fill('839275'); await ask.getByLabel('PIN again').fill('839275')
  await page.screenshot({ path: shotPath('feat-passkeys', 'save.png') })
  await ask.getByRole('button', { name: 'Save passkey' }).click()
  await expect.poll(out).toBe('registered')
  await expect(ask).toHaveCount(0)

  // 2. Sign in: a wrong PIN keeps the prompt, the right one signs in, and the site's own check passes
  await press('in')
  await expect(ask).toContainText('Sign in to localhost with your passkey?')
  await ask.getByLabel('PIN').fill('000999'); await ask.getByRole('button', { name: 'Sign in' }).click()
  await expect(ask).toContainText('That PIN is not right.')
  expect(await out()).toBe('...')
  await ask.getByLabel('PIN').fill('839275')
  await page.screenshot({ path: shotPath('feat-passkeys', 'sign-in.png') })
  await ask.getByRole('button', { name: 'Sign in' }).click()
  await expect.poll(out).toBe('welcome ann-1')

  // 3. Cancel tells the site nothing but "not allowed"; leaving the page closes the prompt
  await press('in'); await expect(ask).toBeVisible(); await page.keyboard.press('Escape')
  await expect.poll(out).toBe('NotAllowedError')
  await press('in'); await expect(ask).toBeVisible(); await go(`http://localhost:${port}/other`)
  await expect(ask).toHaveCount(0)

  // 4. The site's page inside another site's page cannot ask
  await go(`http://127.0.0.1:${port}/framed`)
  await env.app.evaluate(({ webContents }) => { void webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.mainFrame.frames[0]!.executeJavaScript(`document.querySelector('#in').click()`, true) })
  await page.waitForTimeout(1500)
  await expect(ask).toHaveCount(0)

  // 5. Settings lists it and can remove it; the key itself never reaches the window
  await openSettingsPage(page, 'Browser')
  const row = page.locator('.settings-page').getByText('ann@example.test')
  await row.scrollIntoViewIfNeeded(); await expect(row).toBeVisible()
  await page.screenshot({ path: shotPath('feat-passkeys', 'settings.png') })
  expect(Object.keys((await page.evaluate(() => (window as any).desktop.passkeys.list()))[0]).sort()).toEqual(['createdAt', 'id', 'name', 'site', 'usedAt'])
  await page.keyboard.press('Escape')

  // 6. A tab nobody is looking at cannot put a prompt up
  await go(`http://localhost:${port}/`)
  await page.keyboard.press(`${MOD}+t`)
  await expect(page.getByTestId('newtab')).toBeVisible()
  await press('in')
  await expect.poll(out).toBe('NotAllowedError')
  await expect(ask).toHaveCount(0)

  // 7. Handed to a Bot: the page gets no prompt and no signature
  await go(`http://localhost:${port}/`)
  const guest = await env.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.id)
  const bots = await (await fetch(env.url + '/api/agents', { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string }[]
  await page.evaluate(([b, g]) => (window as any).desktop.botweb.handTab(b, g), [bots[0]!.id, guest] as const)
  await press('in')
  await expect.poll(out).toBe('NotAllowedError')
  await expect(ask).toHaveCount(0)
})
