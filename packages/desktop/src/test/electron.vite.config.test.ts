// The dev server `pnpm dev` starts, from the real config on a free port. scripts/audit-allow.json counts on this for the vite exception.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { get } from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'
import config from '../../electron.vite.config'

// With two addresses for localhost, as on a Mac, Node gives each 250 ms to connect. The server runs in this same process and blocks for longer while it compiles.
net.setDefaultAutoSelectFamily(false)
const status = (url: string, headers: Record<string, string> = {}): Promise<number | undefined> =>
  new Promise((done, fail) => { get(url, { agent: false, headers }, (r) => { r.resume().on('end', () => done(r.statusCode)) }).on('error', fail) })
// vite reads port 0 as "not set" and takes its default, the port `pnpm dev` uses
const freePort = (): Promise<number> => new Promise((done, fail) => { const s = net.createServer().on('error', fail); s.listen(0, 'localhost', () => { const { port } = s.address() as net.AddressInfo; s.close(() => done(port)) }) })

test('the dev server answers the app and local tools, and nothing sent by another page', async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'dev-server-'))
  const { renderer } = config as { renderer: Parameters<typeof createServer>[0] & object }
  const server = await createServer({
    ...renderer, configFile: false, root: resolve(import.meta.dirname, '../renderer'), cacheDir, logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: [] }, server: { ...renderer.server, port: await freePort(), strictPort: false, watch: null },
  })
  try {
    await server.listen()
    const base = server.resolvedUrls!.local[0]!
    const { port } = new URL(base)
    assert.notEqual(port, String(renderer.server!.port), 'leaves the port of `pnpm dev` alone')
    for (const path of ['', '@vite/client', 'src/main.tsx']) {
      assert.equal(await status(base + path), 200, path)
      for (const site of ['none', 'same-origin']) assert.equal(await status(base + path, { 'sec-fetch-site': site }), 200, `${path} ${site}`)
      for (const site of ['cross-site', 'same-site']) assert.equal(await status(base + path, { 'sec-fetch-site': site }), 403, `${path} ${site}`)
      for (const host of ['localhost', '127.0.0.1', '[::1]']) assert.equal(await status(base + path, { host: `${host}:${port}` }), 200, `${path} ${host}`)
      for (const host of ['0.0.0.0', '[::ffff:7f00:1]', 'x.localhost']) assert.equal(await status(base + path, { host: `${host}:${port}` }), 403, `${path} ${host}`)
    }
  } finally {
    await server.close()
    rmSync(cacheDir, { recursive: true, force: true })
  }
})
