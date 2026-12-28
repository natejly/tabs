import { createRequire } from 'node:module'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import jsQR from 'jsqr'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// Pairing from the owner's side: the QR code on screen is read back like a camera would and redeemed against this worker's throwaway server. Tailscale and native dialogs are stubs: never the owner's tailnet.
const { PNG } = createRequire(createRequire(import.meta.url).resolve('qrcode'))('pngjs') as { PNG: { sync: { read(b: Buffer): { width: number; height: number; data: Buffer } } } }

type G = { kept?: Map<string, unknown>; calls?: Record<string, unknown[]>; box?: unknown; asked?: unknown[] }
/** Replaces main's answer on a channel; `value` null keeps recording but answers null. */
const fake = (app: ElectronApplication, channel: string, value: unknown) => app.evaluate(({ ipcMain }, [ch, v]) => {
  const g = globalThis as unknown as G, all = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers, kept = (g.kept ??= new Map())
  if (!kept.has(ch as string)) kept.set(ch as string, all.get(ch as string))
  g.calls = { ...g.calls, [ch as string]: [] }
  all.set(ch as string, (_e: unknown, ...args: unknown[]) => { g.calls![ch as string]!.push(args.length > 1 ? args : args[0]); return v })
}, [channel, value] as const)
const calls = (app: ElectronApplication, channel: string) => app.evaluate((_, ch) => (globalThis as unknown as G).calls?.[ch] ?? [], channel)
/** Add a phone's bundle, minted for real on the throwaway server (the real one needs a tailnet address to put in the code), and main's watch for the phone (join.test.ts has the real one). `slow`: ms each later code takes. */
const mintHere = (app: ElectronApplication, url: string, token: string, slow = 0) => app.evaluate(({ ipcMain }, [base, tok, wait]) => {
  const g = globalThis as unknown as G, all = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers, kept = (g.kept ??= new Map())
  for (const ch of ['desktop:mintJoinBundle', 'desktop:phonePaired']) if (!kept.has(ch)) kept.set(ch, all.get(ch))
  const phones = async () => ((await (await fetch(`${base}/api/devices`, { headers: { authorization: `Bearer ${tok}` } })).json()) as { id: string; kind: string; label: string }[]).filter((d) => d.kind === 'phone')
  let known = new Set<string>(), made = 0
  all.set('desktop:phonePaired', async () => { const p = (await phones()).find((d) => !known.has(d.id)); if (p) known.add(p.id); return p?.label ?? null })
  all.set('desktop:mintJoinBundle', async (_e: unknown, first: boolean) => {
    if (made++) await new Promise((r) => setTimeout(r, wait as number))
    if (first) known = new Set((await phones()).map((d) => d.id))
    const at = 'http://mac.tail1234.ts.net:4000'
    const j = await (await fetch(`${base}/api/devices/pair/start`, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: at, grant: 'owner', secrets: false, label: 'Test phone', phone: true }) })).json() as { code: string; expiresAt: number }
    const n = Buffer.from(JSON.stringify([{ name: 'My computer', url: at, code: j.code }])).toString('base64url')
    return { link: `boathouse://join?v=1&n=${n}`, expiresAt: j.expiresAt, included: [{ name: 'My computer', url: at }], skipped: [], watched: true }
  })
}, [url, token, slow] as const)
test.afterEach(async ({ env, page }) => {
  await env.app.evaluate(({ ipcMain, dialog }) => {
    const g = globalThis as unknown as G, all = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers
    for (const [ch, h] of g.kept ?? []) all.set(ch, h)
    if (g.box) (dialog as unknown as { showMessageBox: unknown }).showMessageBox = g.box
    g.kept = undefined; g.box = undefined
  })
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

/** What a camera pointed at this part of the screen reads, theme and all. */
async function scan(el: Locator): Promise<string | undefined> {
  const p = PNG.sync.read(await el.screenshot())
  return jsQR(new Uint8ClampedArray(p.data), p.width, p.height, { inversionAttempts: 'dontInvert' })?.data
}
const codeIn = (link: string) => (JSON.parse(Buffer.from(new URL(link).searchParams.get('n')!, 'base64url').toString()) as { url: string; code: string }[])[0]!
/** What the iPhone app sends. */
const redeem = (url: string, code: string) => fetch(`${url}/pair/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'iPhone', platform: 'ios' }) })
/** From the next load on, the page itself answers that this session does not exist: a 404 on the wire is a console error, which fails every spec. */
const notHere = (page: Page, id: string) => page.addInitScript((gone) => {
  const orig = window.fetch.bind(window)
  window.fetch = async (input, init) => (new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname.startsWith(`/api/claude-code/sessions/${gone}`) ? Response.json({ error: 'No such session' }, { status: 404 }) : orig(input, init))
}, id)
const addPhone = async (page: Page) => {
  await openSettingsPage(page, 'backends')
  await page.getByRole('button', { name: 'Add a phone' }).click()
  return page.getByRole('dialog', { name: 'Add a phone' })
}

test('Add a phone: the QR code on screen scans, pairs a phone, and the dialog says so', async ({ page, env, theme, size }) => {
  await mintHere(env.app, env.url, env.token, 1500)
  const dlg = await addPhone(page)
  await expect(dlg.getByRole('img', { name: 'Join QR code' })).toBeVisible()
  await expect(dlg.getByText('Waiting for your phone…')).toBeVisible()
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-qr.png`) })
  const link = await scan(dlg)
  expect(link).toMatch(/^boathouse:\/\/join\?v=1&n=/)
  const node = codeIn(link!)
  expect(node.url).toBe('http://mac.tail1234.ts.net:4000') // a name an iPhone accepts, never loopback

  expect((await redeem(env.url, node.code)).status).toBe(200)
  await expect(dlg.getByText(/^Test phone is paired/)).toBeVisible()
  await expect(dlg.getByRole('img')).toHaveCount(0) // the used code is gone
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-paired.png`) })

  await dlg.getByRole('button', { name: 'Add another phone' }).click()
  await expect(dlg.getByText(/is paired/)).toHaveCount(0)
  await expect(dlg.getByRole('img')).toHaveCount(0) // the used code does not come back while the next one is made
  await expect(dlg.getByRole('img', { name: 'Join QR code' })).toBeVisible()
  const next = codeIn((await scan(dlg))!)
  expect(next.code).not.toBe(node.code)
  await dlg.getByRole('button', { name: 'Close' }).last().click()
})

test('Add a phone: a code to type takes the QR code\'s place, because it ends it', async ({ page, env }) => {
  await mintHere(env.app, env.url, env.token)
  await fake(env.app, 'desktop:tailscaleStatus', { installed: true, connected: true, funnel: false })
  await page.route(/\/api\/bind$/, (r) => r.fulfill({ json: { hosts: ['127.0.0.1', '100.64.0.9'], tailnetIp: '100.64.0.9' } }))
  const dlg = await addPhone(page)
  await expect(dlg.getByRole('img', { name: 'Join QR code' })).toBeVisible()
  const scanned = codeIn((await scan(dlg))!)
  await expect(dlg.getByRole('button', { name: 'Enter a code instead' })).toBeInViewport({ ratio: 1 }) // not below the fold of a 600px window
  await dlg.getByRole('button', { name: 'Enter a code instead' }).click()
  const code = dlg.getByText(/^\d{6}$/)
  await expect(code).toBeVisible() // no second button to press
  await expect(dlg.getByRole('img')).toHaveCount(0)
  await expect(dlg.getByText(/limited access to this server/)).toBeVisible()
  expect((await redeem(env.url, scanned.code)).status).toBe(400) // the QR code's own code is over: it must not be on screen
  expect((await redeem(env.url, (await code.textContent())!)).status).toBe(200)
  await expect(dlg.getByText(/^iPhone is paired/)).toBeVisible()
  await dlg.getByRole('button', { name: 'Done' }).click()
})

test('Pair another computer: one box takes the link, the terminal command or an address', async ({ page, env, theme, size }) => {
  await fake(env.app, 'desktop:joinNodes', { ok: true, results: [{ name: 'studio', url: 'http://100.64.0.6:4000', ok: true, backendId: 'b1', serves: false }] })
  await fake(env.app, 'desktop:pairBack', 'cancelled')
  await fake(env.app, 'desktop:pairWithHome', { ok: false, error: 'That code expired. Get a new code on the computer that runs the server.' })
  await openSettingsPage(page, 'backends')
  await page.getByRole('button', { name: 'Pair another computer' }).click()
  const dlg = page.getByRole('dialog', { name: 'Pair another computer' })
  const box = dlg.getByLabel('Its address or link'), code = dlg.getByLabel('Pairing code')

  await box.fill('tabs-daemon join http://100.64.0.6:4000 12345678')
  await expect(box).toHaveValue('http://100.64.0.6:4000')
  await expect(code).toHaveValue('12345678')
  await code.fill('9221 3017')
  await expect(code).toHaveValue('92213017')
  await code.press('Enter')
  await expect(dlg.getByText('That code expired. Get a new code')).toBeVisible()
  expect(await calls(env.app, 'desktop:pairWithHome')).toEqual([{ url: 'http://100.64.0.6:4000', code: '92213017' }])

  await box.fill('boathouse://join?v=1&n=abc')
  await expect(code).toHaveCount(0) // the link has its own
  await dlg.getByRole('button', { name: 'Join', exact: true }).click()
  await expect(dlg.getByText('Joined')).toBeVisible()
  await expect(dlg.getByRole('button', { name: 'Join', exact: true })).toBeDisabled() // its code is used up
  expect(await calls(env.app, 'desktop:joinNodes')).toEqual(['boathouse://join?v=1&n=abc'])
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-joined.png`) })
  await expect(dlg.getByText('It cannot run commands or use files on this computer.')).toBeVisible() // what the owner answered, not a guess
  await dlg.getByRole('button', { name: 'Pair both ways with studio' }).click()
  await expect(dlg.getByText('It cannot run commands or use files on this computer.')).toBeVisible() // a no in main's question changes nothing
  await fake(env.app, 'desktop:pairBack', 'both')
  await dlg.getByRole('button', { name: 'Pair both ways with studio' }).click()
  await expect(dlg.getByText('studio and this computer can now use each other.')).toBeVisible()
  expect(await calls(env.app, 'desktop:pairBack')).toEqual(['b1'])
  await page.keyboard.press('Escape')
})

test('Your other computers: says which pair by themselves, and what stops the rest', async ({ page, env, theme, size }) => {
  const at = (n: number) => `http://100.64.0.${n}:4000`
  await fake(env.app, 'desktop:localServing', { state: 'on', ip: '100.64.0.1', address: at(1), reachable: true, autoPair: true })
  const rows = [
    { name: 'studio', os: 'macOS', online: true, url: at(6), auto: true, alone: 'soon' },
    { name: 'oldbox', os: 'linux', online: true, url: at(7), auto: true, removed: true },
    { name: 'laptop', os: 'macOS', online: true, url: at(8), auto: true, alone: 'closed' },
    { name: 'attic', os: 'linux', online: true, url: at(9), auto: true, said: 'That computer could not ask Tailscale who is calling.' },
    { name: 'newbox', os: 'linux', online: true, url: at(10), auto: true, twin: 'den' },
    { name: 'mirror', os: 'linux', online: true, url: at(11), auto: true, twin: '' },
    { name: 'left', os: 'linux', online: true, url: at(12), auto: true, backendId: 'b9', removed: true },
    { name: 'shut', os: 'linux', online: true },
  ]
  await fake(env.app, 'desktop:tailnetComputers', rows)
  await openSettingsPage(page, 'backends')
  await expect(page.getByRole('switch', { name: 'Pair my computers automatically' })).toBeChecked()
  const sec = page.getByRole('region', { name: 'Your other computers' }), row = (name: string) => sec.locator('.set-row').filter({ hasText: name })
  await expect(row('studio')).toContainText('Pairs by itself in a moment.')
  await expect(row('studio').getByRole('button', { name: 'Pair with studio' })).toBeVisible() // no need to wait for it
  await expect(row('oldbox')).toContainText('Removed, so it does not pair by itself.')
  await expect(row('oldbox').getByRole('button', { name: 'Enter a code for oldbox' })).toBeVisible()
  await expect(row('laptop')).toContainText('turn on "Let other computers use this server" on this computer too')
  await expect(row('attic')).toContainText('could not ask Tailscale')
  await expect(row('newbox')).toContainText('It has the same id as den')
  await expect(sec.getByRole('button', { name: 'Pair with newbox' })).toBeVisible() // only the owner can say that it is another one
  await expect(row('mirror')).toContainText('It has the same id as this computer, so the two cannot pair.')
  await expect(row('mirror').getByRole('button')).toHaveCount(0)
  await expect(row('left')).toContainText('That computer removed this one. To pair again, use a code from it.')
  await expect(row('shut')).toContainText('Tabs is not open to other computers there.')
  await expect(row('shut').getByRole('button')).toHaveCount(0)
  await sec.scrollIntoViewIfNeeded()
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-by-itself.png`) })

  await fake(env.app, 'desktop:tailnetComputers', [{ name: 'studio', os: 'macOS', online: true, url: at(6), paired: true, both: true, backendId: 'b1' }, ...rows.slice(1)])
  await expect(row('studio')).toContainText('Each can run Bots and coding sessions on the other.', { timeout: 10_000 }) // the page follows, with nothing pressed
})

test('Turn on: the switch can be off before it, the other rows follow with nothing else pressed, and the keyboard stays in place', async ({ page, env, theme, size }) => {
  const off = { state: 'off', ip: '100.64.0.1', autoPair: true }, open = { state: 'on', ip: '100.64.0.1', address: 'http://100.64.0.1:4000', reachable: true, autoPair: true }
  const studio = { name: 'studio', os: 'macOS', online: true, url: 'http://100.64.0.6:4000', auto: true }
  await fake(env.app, 'desktop:localServing', { ...off, state: 'taken' })
  await fake(env.app, 'desktop:tailnetComputers', [{ ...studio, alone: 'closed' }])
  await openSettingsPage(page, 'backends')
  const own = page.getByRole('region', { name: 'This computer’s server' }), row = page.getByRole('region', { name: 'Your other computers' }).locator('.set-row').filter({ hasText: 'studio' }), sw = own.getByRole('switch', { name: 'Pair my computers automatically' })
  await expect(own).toContainText('Another program is using the address your other computers would use.')
  await expect(own).toContainText('Once it is open, your other computers pair with this one by themselves') // the button here opens it as well
  await fake(env.app, 'desktop:localServing', off)
  await fake(env.app, 'desktop:localAutoPair', off)
  await fake(env.app, 'desktop:localServe', off)
  await own.getByRole('button', { name: 'Try again' }).click()
  await expect(own.getByRole('button', { name: 'Turn on' })).toBeEnabled()
  await expect(sw).toBeChecked()
  await expect(own).toContainText('where Tabs is closed or not installed, any program could pass for Tabs and get full control of this computer. A notification names each computer that comes in.')
  await expect(row).toContainText('turn on "Let other computers use this server" on this computer too')
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-before-turn-on.png`) })

  await fake(env.app, 'desktop:localServing', open)
  await fake(env.app, 'desktop:localServe', open)
  await fake(env.app, 'desktop:tailnetComputers', [{ ...studio, alone: 'soon' }])
  await own.getByRole('button', { name: 'Turn on' }).focus()
  await page.keyboard.press('Enter')
  await expect(row).toContainText('Pairs by itself in a moment.')
  await expect(sw).toBeFocused()
  await fake(env.app, 'desktop:tailnetComputers', [studio])
  await fake(env.app, 'desktop:localServing', { ...open, autoPair: false })
  await fake(env.app, 'desktop:localAutoPair', { ...open, autoPair: false })
  await page.keyboard.press('Space')
  await expect(sw).not.toBeChecked()
  await expect(row).toContainText('Ready. Pairs without a code.')
  expect(await calls(env.app, 'desktop:localAutoPair')).toEqual([false])
})

test('a new Tailscale address: the page says that Tabs moves its server by itself, and follows with nothing pressed', async ({ page, env, theme, size }) => {
  const at = (n: number) => `http://100.64.0.${n}:4000`
  await fake(env.app, 'desktop:localServing', { state: 'restart', ip: '100.64.0.2', address: at(1), autoPair: true })
  await fake(env.app, 'desktop:tailnetComputers', [])
  await openSettingsPage(page, 'backends')
  const own = page.getByRole('region', { name: 'This computer’s server' })
  await expect(own).toContainText('This computer has a new Tailscale address. Tabs moves its server there by itself')
  await expect(own.getByRole('button', { name: 'Try again' })).toBeVisible()
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-new-address.png`) })
  await fake(env.app, 'desktop:localServing', { state: 'on', ip: '100.64.0.2', address: at(2), reachable: true, autoPair: true })
  await expect(own).toContainText(`On at ${at(2)}.`, { timeout: 10_000 })
})

test('one whose access was ended: its row says what is left and offers both ways', async ({ page, env, theme, size }) => {
  const said = 'This computer can use it. Its access here was ended, so it can neither use this computer nor run anything here.'
  const studio = { name: 'studio', os: 'macOS', online: true, url: 'http://100.64.0.6:4000', auto: true, paired: true, backendId: 'b1' }
  await fake(env.app, 'desktop:localServing', { state: 'on', ip: '100.64.0.1', address: 'http://100.64.0.1:4000', reachable: true, autoPair: true })
  await fake(env.app, 'desktop:tailnetComputers', [{ ...studio, both: true }])
  await fake(env.app, 'desktop:pairBack', 'both')
  await openSettingsPage(page, 'backends')
  const row = page.getByRole('region', { name: 'Your other computers' }).locator('.set-row').filter({ hasText: 'studio' })
  await expect(row).toContainText('Each can run Bots and coding sessions on the other.')
  await fake(env.app, 'desktop:tailnetComputers', [{ ...studio, said }])
  await page.evaluate(() => window.dispatchEvent(new Event('boathouse:bind'))) // what Revoke on this page sends
  await expect(row).toContainText(said)
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-access-ended.png`) })
  await row.getByRole('button', { name: 'Pair both ways with studio' }).click()
  await expect.poll(() => calls(env.app, 'desktop:pairBack')).toEqual(['b1'])
})

test('one way so far says the rest follows; removing a computer offers to end its access too, and its row says when it still has it', async ({ page, env, theme, size }) => {
  const view = (id: string, name: string, kind: string) => ({ id, name, url: kind === 'local' ? 'http://localhost:4000' : 'http://100.64.0.6:4000', kind, pairedAt: 0, lastUsedAt: 0, active: kind === 'local', running: kind === 'local', removable: kind !== 'local', routes: [], pinned: false, mcpUrl: '' })
  const studio = { name: 'studio', os: 'macOS', online: true, url: 'http://100.64.0.6:4000', auto: true }
  await fake(env.app, 'desktop:listBackends', [view('local', 'desk', 'local'), view('b1', 'studio', 'remote')])
  await fake(env.app, 'desktop:backendStatus', { local: 'online', b1: 'online' })
  await fake(env.app, 'desktop:localServing', { state: 'on', ip: '100.64.0.1', address: 'http://100.64.0.1:4000', reachable: true, autoPair: true })
  await fake(env.app, 'desktop:tailnetComputers', [{ ...studio, paired: true, backendId: 'b1', alone: 'soon' }])
  await fake(env.app, 'desktop:canUseThis', true)
  await fake(env.app, 'desktop:removeBackend', { ok: true })
  await fake(env.app, 'desktop:endAccess', { ok: true })
  await openSettingsPage(page, 'backends')
  const row = page.getByRole('region', { name: 'Your other computers' }).locator('.set-row').filter({ hasText: 'studio' })
  await expect(row).toContainText('Paired. The other direction follows by itself.')
  await expect(row.getByRole('button')).toHaveCount(0)

  const ask = async () => { await page.getByRole('region', { name: 'Servers', exact: true }).getByRole('button', { name: 'Remove', exact: true }).click(); return page.getByRole('alertdialog', { name: 'Remove studio?' }) }
  let dlg = await ask()
  await expect(dlg.getByRole('checkbox', { name: 'Also end its access to this computer' })).toBeChecked()
  await expect(dlg).toContainText('studio can no longer use this computer')
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-remove.png`) })
  await dlg.getByRole('button', { name: 'Remove' }).click()
  await expect.poll(() => calls(env.app, 'desktop:removeBackend')).toEqual([['b1', true]])
  dlg = await ask()
  await dlg.getByRole('checkbox').click()
  await expect(dlg).toContainText('studio can still run Bots, commands and coding sessions here.')
  await fake(env.app, 'desktop:tailnetComputers', [{ ...studio, removed: true, inside: 'dev-1' }])
  await dlg.getByRole('button', { name: 'Remove' }).click()
  await expect.poll(() => calls(env.app, 'desktop:removeBackend')).toEqual([['b1', true], ['b1', false]])

  await expect(row).toContainText('Not in your list, but it can still use this computer')
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-still-inside.png`) })
  await fake(env.app, 'desktop:tailnetComputers', [{ ...studio, removed: true }])
  await row.getByRole('button', { name: 'End access for studio' }).click()
  await expect(row).toContainText('Removed, so it does not pair by itself.')
  expect(await calls(env.app, 'desktop:endAccess')).toEqual(['dev-1'])

  // It is in the list still, and was removed over there: "Not in your list" would be wrong.
  await fake(env.app, 'desktop:tailnetComputers', [{ ...studio, removed: true, backendId: 'b1', inside: 'dev-1' }])
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(row).toContainText('That computer removed this one, but it can still use this computer')
  await expect(row).not.toContainText('Not in your list')
  await expect(row.getByRole('button', { name: 'End access for studio' })).toBeVisible()
})

test('while this computer\'s own server does not run, nothing claims to know who can use it: a paired row, and Remove', async ({ page, env, theme, size }) => {
  const view = (id: string, name: string, kind: string) => ({ id, name, url: kind === 'local' ? 'http://localhost:4000' : 'http://100.64.0.6:4000', kind, pairedAt: 0, lastUsedAt: 0, active: kind !== 'local', running: kind !== 'local', removable: kind !== 'local', routes: [], pinned: false, mcpUrl: 'x' })
  await fake(env.app, 'desktop:listBackends', [view('local', 'desk', 'local'), view('b1', 'studio', 'remote')])
  await fake(env.app, 'desktop:backendStatus', { b1: 'online' })
  await fake(env.app, 'desktop:localServing', { state: 'server-down', ip: '100.64.0.1' })
  await fake(env.app, 'desktop:tailnetComputers', [{ name: 'studio', os: 'macOS', online: true, url: 'http://100.64.0.6:4000', auto: true, paired: true, backendId: 'b1', alone: 'down' }])
  await fake(env.app, 'desktop:canUseThis', 'unknown')
  await fake(env.app, 'desktop:removeBackend', { ok: true })
  await openSettingsPage(page, 'backends')
  const row = page.getByRole('region', { name: 'Your other computers' }).locator('.set-row').filter({ hasText: 'studio' })
  await expect(row).toContainText("This computer's own server is not running, so Tabs can't check if it can use this one too.")
  await expect(row.getByRole('button')).toHaveCount(0)
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-own-server-down.png`) })
  await page.getByRole('region', { name: 'Servers', exact: true }).getByRole('button', { name: 'Remove', exact: true }).click()
  const dlg = page.getByRole('alertdialog', { name: 'Remove studio?' }), box = dlg.getByRole('checkbox', { name: 'Also end its access to this computer' })
  await expect(box).toBeChecked()
  await expect(dlg).toContainText("Tabs can't check if studio can use it. If it can, that ends when the server starts again.")
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-remove-unknown.png`) })
  await box.click()
  await expect(dlg).toContainText('studio may still be able to run Bots, commands and coding sessions here.')
  await box.click()
  await dlg.getByRole('button', { name: 'Remove' }).click()
  await expect.poll(() => calls(env.app, 'desktop:removeBackend')).toEqual([['b1', true]])
})

test('Settings search finds both switches', async ({ page, env }) => {
  await fake(env.app, 'desktop:localServing', { state: 'off', ip: '100.64.0.1', autoPair: true })
  await fake(env.app, 'desktop:tailnetComputers', [])
  await openSettingsPage(page, 'general')
  for (const [q, name] of [['auto pair', 'Pair my computers automatically'], ['other computers use', 'Let other computers use this server']] as const) {
    await page.getByRole('combobox', { name: 'Search settings' }).fill(q)
    await page.getByRole('option').filter({ hasText: name }).first().click()
    const row = page.locator('.set-row[data-setting]').filter({ hasText: name }).first()
    await expect(row).toBeFocused() // the jump is over: it moves the focus, which closes a search typed before
    await expect(row).toBeInViewport()
  }
})

test('a pair link from outside opens the form with its address, never its code', async ({ page, env }) => {
  await env.app.evaluate(({ dialog }) => {
    const g = globalThis as unknown as G; g.box = dialog.showMessageBox; g.asked = []
    ;(dialog as unknown as { showMessageBox: unknown }).showMessageBox = async (...a: unknown[]) => { g.asked!.push(a.at(-1)); return { response: 0, checkboxChecked: false } }
  })
  const open = (n = 6) => env.app.evaluate(({ app }, ip) => { (app.emit as (...a: unknown[]) => void)('open-url', { preventDefault() {} }, `boathouse://pair?url=http%3A%2F%2F100.64.0.${ip}%3A4000&code=123456`) }, n)
  const dlg = page.getByRole('dialog', { name: 'Pair another computer' })
  await open()
  await expect(dlg.getByLabel('Its address or link')).toHaveValue('http://100.64.0.6:4000')
  await expect(dlg.getByLabel('Pairing code')).toHaveValue('')
  await expect(dlg.getByLabel('Pairing code')).toBeFocused()
  await dlg.getByRole('button', { name: 'Close' }).first().click()
  await open() // the page is open already this time
  await expect(dlg.getByLabel('Its address or link')).toHaveValue('http://100.64.0.6:4000')
  await dlg.getByLabel('Pairing code').fill('99887766')
  await open(7) // a second link while the form is up: a fresh form, so the code typed for the first is not sent to the second
  await expect(dlg.getByLabel('Its address or link')).toHaveValue('http://100.64.0.7:4000')
  await expect(dlg.getByLabel('Pairing code')).toHaveValue('')
  expect(JSON.stringify(await env.app.evaluate(() => (globalThis as unknown as G).asked))).not.toContain('123456')
  await page.keyboard.press('Escape')
})

test('a session link from another computer: says which computer could not be asked, then that it is not here, on a Bot that exists', async ({ page, env, theme, size }) => {
  // In the page, not a route: a failed response on the wire is a console error, which fails every spec. The server's own answers: claude-code/peers.route.test.ts.
  await page.evaluate(() => {
    const w = window as unknown as { __away: boolean }, orig = window.fetch.bind(window)
    w.__away = true
    window.fetch = async (input, init) => {
      const at = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (!at.startsWith('/api/claude-code/sessions/elsewhere1')) return orig(input, init)
      return w.__away ? Response.json({ error: 'peer_offline', message: 'This session is not on this server. Could not ask Studio, so it may be there.' }, { status: 502 }) : Response.json({ error: 'No such session' }, { status: 404 })
    }
  })
  await env.app.evaluate(({ app }) => { (app.emit as (...a: unknown[]) => void)('open-url', { preventDefault() {} }, 'boathouse://thread/bot-of-another-server/elsewhere1') })
  await expect(page.getByText(/Could not ask Studio/).first()).toBeVisible()
  await expect(page.getByLabel('Message').first()).toBeAttached() // the chat behind it is a real Bot's, not an empty one
  await page.evaluate(() => { (window as unknown as { __away: boolean }).__away = false }) // Studio is back and does not have it either
  await page.getByRole('button', { name: /Retry|Try again/ }).first().click()
  await expect(page.getByText('This session is not here')).toBeVisible()
  await expect(page.getByText(/Settings > Serving > More > Linked servers/)).toBeVisible()
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-session-gone.png`) })
  await notHere(page, 'elsewhere1') // the app comes back on this session, also in the tests after this one
  await page.reload() // drops the fetch stub
})

test('a session link that starts the app waits for the Bots, then opens on one that exists', async ({ page, env }) => {
  let release = () => {}
  const held = new Promise<void>((r) => { release = r })
  await notHere(page, 'early1')
  await page.route(/\/api\/agents(\?|$)/, async (r) => { await held; await r.continue() })
  await page.reload()
  await env.app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('desktop:navigate', 'code:bot-of-another-server/early1') })
  await page.waitForTimeout(300)
  release()
  await expect(page.getByText('This session is not here')).toBeVisible()
  await expect(page.getByLabel('Message').first()).toBeAttached()
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})
