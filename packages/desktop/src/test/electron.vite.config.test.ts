// The dev server `pnpm dev` starts, from the real config on a free port. scripts/audit-allow.json counts on this for the vite exception.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'
import config from '../../electron.vite.config'

const status = (url: string, site?: string): Promise<number | undefined> =>
  new Promise((done, fail) => { get(url, { agent: false, headers: site ? { 'sec-fetch-site': site } : {} }, (r) => { r.resume().on('end', () => done(r.statusCode)) }).on('error', fail) })

test('the dev server answers the app and local tools, and nothing sent by another page', async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'dev-server-'))
  const { renderer } = config as { renderer: Parameters<typeof createServer>[0] & object }
  const server = await createServer({
    ...renderer, configFile: false, root: resolve(import.meta.dirname, '../renderer'), cacheDir, logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: [] }, server: { ...renderer.server, port: 0, watch: null },
  })
  try {
    await server.listen()
    const base = server.resolvedUrls!.local[0]!
    for (const path of ['', '@vite/client', 'src/main.tsx']) {
      for (const site of [undefined, 'none', 'same-origin']) assert.equal(await status(base + path, site), 200, `${path} ${site}`)
      for (const site of ['cross-site', 'same-site']) assert.equal(await status(base + path, site), 403, `${path} ${site}`)
    }
  } finally {
    await server.close()
    rmSync(cacheDir, { recursive: true, force: true })
  }
})
