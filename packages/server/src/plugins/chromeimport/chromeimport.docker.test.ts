import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChromeCookie, ChromeImportResult } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { boxName, createDockerBox, dockerCli } from '../computer/docker.js'
import { createDockerDisplay } from '../computer/docker-display.js'
import { boxBrowserFor as browserFor } from '../computer/browser.js'
import { liveFor } from './cookies.js'

// Needs a running Docker and the display image: BOATHOUSE_DOCKER_TESTS=1 BOATHOUSE_BOX_IMAGE=boathouse-box-display:4 pnpm test
// Fixture cookies on made-up domains only; the Bot's real Chromium is the only thing that sees them.
const IMAGE = process.env.BOATHOUSE_BOX_IMAGE ?? 'boathouse-box-display:4'
const ck = (host: string, name: string, over: Partial<ChromeCookie> = {}): ChromeCookie => ({ host, name, value: `fixture-${name}`, path: '/', secure: true, httpOnly: true, sameSite: 'Lax', expires: Math.floor(Date.now() / 1000) + 86_400, ...over })

test('real box browser: fixture cookies are injected over CDP, read back by CDP, replaced on re-import, and removed by revoke', { skip: !process.env.BOATHOUSE_DOCKER_TESTS, timeout: 300_000 }, async () => {
  const box = createDockerBox(IMAGE, { lazyStart: true })
  const display = createDockerDisplay({ box, run: dockerCli, name: boxName, image: IMAGE })
  Object.assign(box, { display, pipe: display.openPipe })
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), box)
  const bot = ctx.agents.create({ name: 'Importer' })
  ctx.bridge.hello('m1', { label: 'Fixture Mac', localRoot: '/', supervised: false, localToolPermission: 'ask', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, chrome: true }, platform: 'darwin' })
  let cookies: ChromeCookie[] = [ck('.fixture-a.test', 'sess'), ck('app.fixture-a.test', 'tok', { sameSite: 'None', expires: undefined }), ck('fixture-a.test', 'plain', { secure: false, sameSite: 'unspecified' }), ck('.fixture-b.test', 'other')]
  ctx.bridge.request = async (f) => ({ type: 'chrome', requestId: (f as { requestId: string }).requestId, cookies, skipped: {} })
  const app = createApp(ctx, 'tok')
  const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  const post = (p: string, b: unknown) => app.request(p, { method: 'POST', headers: H, body: JSON.stringify(b) })
  const read = async (...sites: string[]) => {
    const cdp = (await browserFor(ctx, bot).cdp(bot.id))!
    try { return ((await cdp.send('Storage.getCookies', {})) as { cookies: { name: string; value: string; domain: string; secure: boolean; httpOnly: boolean; sameSite?: string; session: boolean }[] }).cookies.filter((c) => sites.some((s) => c.domain.replace(/^\./, '').endsWith(s))) } finally { cdp.close() }
  }
  try {
    const r = await post('/api/chromeimport/import', { agentId: bot.id, sites: ['fixture-a.test', 'fixture-b.test'] })
    assert.equal(r.status, 200, await r.clone().text())
    assert.deepEqual(((await r.json()) as ChromeImportResult).imported, { 'fixture-a.test': 3, 'fixture-b.test': 1 })

    const live = await read('fixture-a.test', 'fixture-b.test')
    assert.deepEqual(live.map((c) => c.name).sort(), ['other', 'plain', 'sess', 'tok'])
    const by = Object.fromEntries(live.map((c) => [c.name, c]))
    assert.equal(by.sess!.value, 'fixture-sess')
    assert.equal(by.sess!.domain, '.fixture-a.test')
    assert.equal(by.sess!.httpOnly, true)
    assert.equal(by.sess!.sameSite, 'Lax')
    assert.equal(by.tok!.session, true)
    assert.equal(by.tok!.domain, 'app.fixture-a.test')
    assert.equal(by.plain!.secure, false)

    // Re-import: the stale value is overwritten, and a cookie Chrome no longer has is gone.
    cookies = [ck('.fixture-a.test', 'sess', { value: 'fresh' })]
    assert.equal((await post('/api/chromeimport/import', { agentId: bot.id, sites: ['fixture-a.test'] })).status, 200)
    assert.deepEqual((await read('fixture-a.test')).map((c) => [c.name, c.value]), [['sess', 'fresh']])
    assert.equal((await read('fixture-b.test')).length, 1, 'the other site is untouched')

    // Forget removes them all from the browser profile.
    assert.equal((await post('/api/chromeimport/forget', { agentId: bot.id })).status, 200)
    assert.deepEqual(await read('fixture-a.test', 'fixture-b.test'), [])
    assert.deepEqual(await (async () => { const c = (await browserFor(ctx, bot).cdp(bot.id))!; try { return await liveFor(c, ['fixture-a.test']) } finally { c.close() } })(), [])
  } finally {
    await box.reset(bot.id).catch(() => {})
    cleanup()
  }
})

test('real box: Default/Cookies is a link into RAM, no regular cookie file is on disk, and the RAM file holds the DB after a setCookies', { skip: !process.env.BOATHOUSE_DOCKER_TESTS, timeout: 300_000 }, async () => {
  const box = createDockerBox(IMAGE, { lazyStart: true })
  const display = createDockerDisplay({ box, run: dockerCli, name: boxName, image: IMAGE })
  Object.assign(box, { display, pipe: display.openPipe })
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), box)
  const bot = ctx.agents.create({ name: 'Ram' })
  try {
    await browserFor(ctx, bot).ensure(bot.id)
    const cdp = (await browserFor(ctx, bot).cdp(bot.id))!
    try { await cdp.send('Storage.setCookies', { cookies: [{ name: 'ram', value: 'fixture-ram-value', domain: 'fixture-ram.test', path: '/', expires: Math.floor(Date.now() / 1000) + 3600 }] }) } finally { cdp.close() }
    await new Promise((r) => setTimeout(r, 3000)) // Chromium flushes the cookie DB lazily
    const r = await box.exec(bot.id, 'readlink /home/chrome/.chrome-profile/Default/Cookies; find /home/chrome/.chrome-profile \\( -name "Cookies*" -o -name Network \\) ! -type l -type f; echo --; stat -c %s /dev/shm/chrome-net/Cookies', { as: 'screen' })
    const [links, size] = r.output.split('--')
    assert.match(links!, /^\/dev\/shm\/chrome-net\/Cookies\n$/, 'a link, and no regular Cookies* file anywhere under the profile')
    assert.ok(Number(size!.trim()) > 0, 'the RAM file is non-empty')
    assert.notEqual((await box.exec(bot.id, 'ls /home/chrome /dev/shm/chrome-net')).exitCode, 0, 'the Bot user cannot list them')
  } finally { await box.reset(bot.id); cleanup() }
})
