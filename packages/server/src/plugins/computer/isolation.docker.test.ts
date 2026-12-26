import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { targetOf } from '../../toolpipeline.js'
import type { ToolCtx } from '../../tools/types.js'
import { boxBrowserFor as browserFor } from './browser.js'
import { boxName, createDockerBox, dockerCli } from './docker.js'
import { createDockerDisplay } from './docker-display.js'
import { deliverTool } from './deliver.js'

// Needs Docker and the display image: BOATHOUSE_DOCKER_TESTS=1 BOATHOUSE_BOX_IMAGE=boathouse-box-display:4 pnpm test
const IMAGE = process.env.BOATHOUSE_BOX_IMAGE ?? 'boathouse-box-display:4'
const MARK = 'ISOLATION_MARKER_VALUE'

test('real box: the Bot\'s shell (user box) cannot read the browser profile, reach its DevTools, or become the browser user; the browser still works; deliver refuses the profile', { skip: !process.env.BOATHOUSE_DOCKER_TESTS, timeout: 300_000 }, async () => {
  const box = createDockerBox(IMAGE, { lazyStart: true })
  const display = createDockerDisplay({ box, run: dockerCli, name: boxName, image: IMAGE })
  Object.assign(box, { display, pipe: display.openPipe })
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), box)
  const bot = ctx.agents.create({ name: 'Isolated' })
  const sh = async (c: string) => (await box.exec(bot.id, c, { timeoutSec: 30 })).output
  const code = async (c: string) => (await box.exec(bot.id, c, { timeoutSec: 30 })).exitCode
  try {
    const b = browserFor(ctx, bot)
    assert.equal(await b.ensure(bot.id), 'ready')
    assert.equal(await box.isolated!(bot.id), true)
    const cdp = (await b.cdp(bot.id))!
    await cdp.send('Storage.setCookies', { cookies: [{ name: 'sess', value: MARK, domain: 'fixture.test', path: '/', expires: Math.floor(Date.now() / 1000) + 86_400 }] })
    const back = ((await cdp.send('Storage.getCookies', {})) as { cookies: { value: string }[] }).cookies
    assert.ok(back.some((c) => c.value === MARK), 'the server still reaches the browser')
    cdp.close()
    const asRoot = async (c: string) => (await dockerCli(['exec', '-u', 'root', boxName(bot.id), 'sh', '-c', c])).stdout
    assert.match(await asRoot('ls -ld /home/chrome/.chrome-profile'), /drwx------ .* chrome chrome/)

    assert.equal((await sh('id -un')).trim(), 'box')
    assert.notEqual(await code('cat /home/chrome/.chrome-profile/Default/Cookies'), 0)
    assert.notEqual(await code('ls /home/chrome'), 0)
    assert.notEqual(await code('ls /home/chrome/run'), 0)
    assert.equal((await sh("grep -rl '" + MARK + "' /home /tmp /var /etc 2>/dev/null | head -3")).trim(), '', 'the value is nowhere the Bot can read')
    assert.equal((await sh('find / -xdev -name Cookies -readable -type f 2>/dev/null | head -3')).trim(), '')
    assert.notEqual(await code('curl -sf -m 3 http://127.0.0.1:9222/json/version'), 0)
    assert.notEqual(await code('socat - UNIX-CONNECT:/home/chrome/run/cdp.sock </dev/null'), 0)
    assert.equal((await sh('ss -ltn 2>/dev/null | grep -c 9222 || true')).trim(), '0')
    assert.notEqual(await code('sudo -n true'), 0)
    assert.notEqual(await code('echo x | su -c id chrome'), 0)
    assert.notEqual(await code('echo x | su -c id root'), 0)
    assert.notEqual(await code('cat /proc/$(pgrep -u chrome -x chromium | head -1)/environ'), 0)
    await sh('kill -9 $(pgrep -u chrome -x chromium | head -1) 2>&1')
    assert.notEqual((await sh('pgrep -u chrome -x chromium | head -1')).trim(), '', 'the Bot cannot kill the browser')
    assert.equal((await sh('id -G')).trim(), '1100', 'in no other group')
    await box.writeFile(bot.id, '/home/box/w.txt', 'hi')
    assert.match(await asRoot('stat -c %U /home/box/w.txt'), /box/)
    await assert.rejects(box.readFile(bot.id, '/home/chrome/.chrome-profile/Default/Cookies'))
    await assert.rejects(box.copyOut!(bot.id, '/home/chrome/.chrome-profile/Default/Cookies'), /private|outside/)

    const t = targetOf(ctx, { agentId: bot.id, sessionId: ctx.agents.get(bot.id)!.currentSessionId })
    const turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
    const run = (paths: string[]) => deliverTool.run({ paths }, { ctx, t, turn, authorizedBy: 'standing', signal: new AbortController().signal, widget: () => 'e' } as unknown as ToolCtx)
    await assert.rejects(run(['/home/chrome/.chrome-profile/Default/Cookies']), /private|outside/)
    await assert.rejects(run(['/home/chrome/.chrome-profile']), /private|outside/)
    await assert.rejects(run(['.chrome-profile/Default/Cookies']), /private/)
    await assert.rejects(run(['/home/box/.chrome-profile']), /private/)
    assert.ok((await display.screenshot(bot.id, { maxWidth: 320 })).jpegBase64.length > 100)
    assert.equal(await code('DISPLAY=:1 xdotool getdisplaygeometry'), 0)
  } finally {
    await box.reset(bot.id).catch(() => {})
    cleanup()
  }
})
