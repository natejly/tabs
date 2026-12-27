import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { boxBrowserFor } from './browser.js'
import { boxName, chromeVolume, DISPLAY_BOX_IMAGE } from './docker.js'
import { exec } from './runtime.js'
import { sandboxFor } from './sandbox.js'

// Needs a Mac with Apple's `container` running and the display image built there (Settings > Computer, or `container build -t boathouse-box-display:4 docker/box-display`):
//   BOATHOUSE_APPLE_CONTAINER_TESTS=1 [BOATHOUSE_LIVE_SHOTS=<folder>] tsx --test src/plugins/computer/apple-container.live.test.ts
// It starts one real Bot computer under a fresh Bot id through the sandbox slot and the HTTP routes, and removes it at the end.
const cli = (args: string[]) => exec('container', args, { timeoutMs: 30_000 })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const jpeg = (b: Buffer) => b.length > 1000 && b[0] === 0xff && b[1] === 0xd8

test('real Apple container: the full Bot image starts, the screen is read and driven through the routes, and stop and reset leave nothing behind', { skip: !process.env.BOATHOUSE_APPLE_CONTAINER_TESTS, timeout: 600_000 }, async (t) => {
  assert.equal((await cli(['system', 'status'])).code, 0, 'the container system service is not running (container system start)')
  assert.equal((await cli(['image', 'inspect', DISPLAY_BOX_IMAGE])).code, 0, `${DISPLAY_BOX_IMAGE} is not in Apple's image store; build it first`)
  const names = async () => (JSON.parse((await cli(['list', '--all', '--format', 'json'])).stdout || '[]') as { configuration?: { id?: string }; id?: string }[]).map((r) => r.configuration?.id ?? r.id ?? '')
  const volumes = async () => (await cli(['volume', 'list', '--quiet'])).stdout.split('\n').map((l) => l.trim()).filter(Boolean)
  const networks = async () => (await cli(['network', 'list', '--quiet'])).stdout.split('\n').map((l) => l.trim()).filter(Boolean).sort()
  const before = { names: await names(), volumes: await volumes(), networks: await networks() }

  const shots = process.env.BOATHOUSE_LIVE_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'apple-container-live-'))
  fs.mkdirSync(shots, { recursive: true })
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  const headers = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  const get = (p: string) => app.request(p, { headers })
  const send = (method: string, p: string, body?: unknown) => app.request(p, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const ok = async (r: Response | Promise<Response>) => { const res = await r; const text = await res.text(); assert.equal(res.status, 200, text); return JSON.parse(text) as Record<string, unknown> }
  const bot = ctx.agents.create({ name: 'Apple live check' })
  const id = bot.id, name = boxName(id), base = `/api/agents/${id}`
  let sb: ReturnType<typeof sandboxFor> | undefined
  try {
    // Settings > Computer > "Bot computers run in": the same write the app makes.
    await ok(send('PUT', '/api/capabilities/sandbox', { provider: 'apple-container' }))
    assert.deepEqual(await ok(get(`${base}/box`)), { state: 'absent', provider: 'apple-container', label: name })
    sb = sandboxFor(ctx, id)

    // Start: the Wake button. Creates the container and both volumes, provisions the users, starts Xvfb, openbox, the dock and x11vnc.
    const started = Date.now()
    const woke = await ok(send('POST', `${base}/display/wake`))
    t.diagnostic(`wake took ${Date.now() - started} ms`)
    assert.equal(woke.state, 'running')
    assert.equal(woke.display, 'ready')
    assert.equal(await sb.isolated!(id), true, 'the Bot runs as the unprivileged box user')
    const row = (JSON.parse((await cli(['inspect', name])).stdout) as { configuration: { image: { reference: string }; publishedPorts?: unknown[]; mounts?: { destination?: string }[] } }[])[0]!
    assert.match(row.configuration.image.reference, /boathouse-box-display:4$/)
    assert.deepEqual(row.configuration.publishedPorts ?? [], [], 'the screen is never a host port')
    assert.deepEqual((await volumes()).filter((v) => v.includes(id)).sort(), [name, chromeVolume(id)].sort())
    assert.equal((await sb.exec(id, 'id -un')).output.trim(), 'box')

    // Live view: the RFB greeting arrives over `container exec socat` (what the WebSocket proxy forwards).
    const rfb = await sb.pipe!(id, 5900)
    const hello = await new Promise<string>((resolve, reject) => { const to = setTimeout(() => reject(new Error('no RFB greeting within 15 s')), 15_000); let got = Buffer.alloc(0); rfb.onData((b) => { got = Buffer.concat([got, b]); if (got.length >= 12) { clearTimeout(to); resolve(got.subarray(0, 12).toString('latin1')) } }) })
    rfb.close()
    assert.equal(hello, 'RFB 003.008\n')

    // The browser (wake starts it in the background) answers on its DevTools socket through the same kind of pipe.
    const browser = boxBrowserFor(ctx, id)
    assert.equal(await browser.ensure(id), 'ready')
    const cdp = (await browser.cdp(id))!
    const version = await cdp.send('Browser.getVersion') as { product: string }
    cdp.close()
    t.diagnostic(`browser: ${version.product}`)
    assert.match(version.product, /Chrom/)

    // Screenshot route.
    const shot = async (file: string) => { const r = await get(`${base}/display/screenshot`); const b = Buffer.from(await r.arrayBuffer()); assert.equal(r.status, 200, b.toString('utf8').slice(0, 200)); assert.ok(jpeg(b), 'a JPEG came back'); fs.writeFileSync(path.join(shots, file), b); return b }
    const first = await shot('1-desktop.jpg')

    // Input is refused until the owner takes control, then goes through.
    assert.equal((await send('POST', `${base}/display/input`, { type: 'click', x: 440, y: 320 })).status, 409)
    assert.deepEqual(await ok(send('POST', `${base}/display/control`, { on: true })), { control: true })
    // A terminal to type into, opened as the Bot's user the way a GUI program from box_shell is.
    await sb.execArgv!(id, ['xterm', '-geometry', '80x24+200+150'], { detach: true })
    let seen = false
    for (let i = 0; i < 50 && !seen; i++) { seen = (await sb.exec(id, 'DISPLAY=:1 xdotool search --onlyvisible --class xterm | head -1')).output.trim() !== ''; if (!seen) await sleep(200) }
    assert.ok(seen, 'xterm opened on the screen')
    await ok(send('POST', `${base}/display/input`, { type: 'click', x: 440, y: 320 }))
    assert.match((await sb.exec(id, 'DISPLAY=:1 xdotool getmouselocation')).output, /x:440 y:320/)
    await ok(send('POST', `${base}/display/input`, { type: 'type', text: 'echo typed-through-tabs > /tmp/live-check.txt' }))
    await ok(send('POST', `${base}/display/input`, { type: 'key', keys: 'Return' }))
    let typed = ''
    for (let i = 0; i < 50 && !typed.includes('typed-through-tabs'); i++) { typed = await sb.readFile(id, '/tmp/live-check.txt').catch(() => ''); if (!typed) await sleep(200) }
    assert.equal(typed.trim(), 'typed-through-tabs', 'the keys reached the terminal on the screen')
    await sleep(1_100) // the screenshot route allows one a second
    const second = await shot('2-after-input.jpg')
    assert.notDeepEqual(second, first, 'the screen changed')
    const full = await sb.display!.screenshot(id)
    fs.writeFileSync(path.join(shots, '3-full.jpg'), Buffer.from(full.jpegBase64, 'base64'))
    assert.deepEqual([full.width, full.height], [1280, 800])
    t.diagnostic(`screenshots: ${shots}`)

    // Stop keeps the container and its files; waking it again brings the same screen back (a stale X lock must not block it).
    await sb.writeFile(id, '/home/box/kept.txt', 'kept')
    assert.equal((await ok(send('POST', `${base}/box/stop`))).state, 'stopped')
    assert.ok((await names()).includes(name))
    await sleep(5_100) // WAKE_GAP_MS
    const again = await ok(send('POST', `${base}/display/wake`))
    assert.equal(again.display, 'ready')
    assert.equal(await sb.readFile(id, '/home/box/kept.txt'), 'kept')

    // Reset: the container and every volume go.
    assert.equal((await ok(send('POST', `${base}/box/reset`))).state, 'absent')
    assert.deepEqual(await names(), before.names, 'no container left behind')
    assert.deepEqual(await volumes(), before.volumes, 'no volume left behind')
    assert.deepEqual(await networks(), before.networks, 'no network left behind')
  } finally {
    await sb?.reset(id).catch(() => {})
    cleanup()
  }
})
