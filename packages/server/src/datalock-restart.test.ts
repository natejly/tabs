import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { IN_USE_EXIT, lockHolder } from '@boathouse/protocol/datalock'
import { freePort, waitUntil } from './chaos/harness.js'
import { answers, boot, folder, sleep, waited } from './datalock.helper.js'

// Whoever starts the server again while the last one is still closing: the desktop app, the dev watcher, launchd or systemd.

test('a restart waits for a server that takes about 3 s to stop', { timeout: 90_000 }, async () => {
  const root = folder()
  const port = await freePort()
  const a = boot(root, port)
  await waitUntil(() => answers(port), 30_000, 'the first server')
  a.child.kill('SIGSTOP')
  a.child.kill('SIGTERM') // delivered when it goes on
  const b = boot(root, port)
  await waitUntil(() => waited.test(b.out()), 20_000, 'the second one to wait')
  await sleep(2500) // plus what closing takes
  a.child.kill('SIGCONT')
  assert.equal(await a.exit, 0)
  await waitUntil(() => answers(port), 30_000, 'the second one')
  assert.equal(lockHolder(root)?.pid, b.child.pid)
})

test('the dev watcher restarts it many times in a row', { timeout: 200_000 }, async () => {
  const root = folder(), trigger = path.join(folder(), 'saved.txt')
  fs.writeFileSync(trigger, '')
  const port = await freePort()
  const w = boot(root, port, [fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url)), 'watch', '--clear-screen=false', '--include', trigger, 'src/main.ts'])
  const holder = () => lockHolder(root)?.pid
  try {
    await waitUntil(() => answers(port), 30_000, 'the first run')
    const seen = new Set([holder()])
    for (const [i, pause] of [0, 150, 400, 900, 1500, 2500, 100, 100, 3000, 700].entries()) { // while it stops, while it boots, and when it is up
      const before = holder()
      fs.writeFileSync(trigger, String(i))
      await sleep(pause)
      if (pause >= 1500) await waitUntil(() => !!holder() && holder() !== before, 30_000, 'the next run') // a slow computer needs longer than the pause
      seen.add(holder())
    }
    await sleep(1000)
    await waitUntil(async () => (await answers(port)) && !!holder(), 30_000, 'the last run')
    assert.ok(seen.size > 3, `it did restart (${seen.size} different servers)`)
    assert.doesNotMatch(w.out(), /is already using/)
  } finally {
    const last = holder()
    w.child.kill('SIGTERM')
    await w.exit
    if (last) await waitUntil(() => { try { process.kill(last, 0); return false } catch { return true } }, 10_000, 'the server to stop')
  }
})

test('a background service that keeps retrying takes over when the app quits', { timeout: 120_000 }, async () => {
  const root = folder()
  const port = await freePort()
  const a = boot(root, port)
  await waitUntil(() => answers(port), 30_000, 'the app’s server')
  // launchd and systemd start it again after every exit that is not 0.
  const codes: (number | null)[] = []
  let run = boot(root, port)
  const service = (async () => { for (;;) { const code = await run.exit; codes.push(code); if (code !== IN_USE_EXIT) return; await sleep(300); run = boot(root, port) } })()
  await waitUntil(() => codes.length > 0, 30_000, 'the first try to give up')
  a.child.kill('SIGTERM')
  assert.equal(await a.exit, 0)
  await waitUntil(async () => (await answers(port)) && lockHolder(root)?.pid === run.child.pid, 30_000, 'the service to take over')
  run.child.kill('SIGTERM')
  await service
  assert.equal(codes.at(-1), 0)
})
