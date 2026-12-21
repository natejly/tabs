import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'

// Bot-written links must not make the server look up or fetch an unknown site. The server fetches only for trusted sites, connected apps, visited sites and cached icons.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const sha = (d: string) => createHash('sha1').update(d).digest('hex')

test('an unknown-domain link in a Bot reply triggers no favicon fetch; a trusted domain still shows its icon', async ({ page, env }) => {
  const api = async (method: string, path: string, body?: unknown) => (await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>
  const cache = join(env.root, 'data', 'favicons')
  mkdirSync(cache, { recursive: true })
  // A cached icon for the trusted site: the server has no network here, so this is how its icon exists. The cache file alone would also serve, so the trust path is covered by the server unit tests.
  writeFileSync(join(cache, sha('trusted.example')), JSON.stringify({ at: Date.now(), miss: false, type: 'image/png', body: PNG.toString('base64') }))
  const before = await api('GET', '/api/settings')
  await api('PUT', '/api/settings', { ...before, trustedDomains: ['trusted.example'] })

  const seen: { domain: string; status: number; cc: string | null }[] = []
  page.on('response', (r) => { const m = /\/api\/favicon\?domain=([^&]+)/.exec(r.url()); if (m) seen.push({ domain: decodeURIComponent(m[1]!), status: r.status(), cc: r.headers()['cache-control'] ?? null }) })

  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const box = shownChat(page).box
  const send = async (text: string, needle: string) => {
    await box.fill(text)
    await box.press('Enter')
    const reply = page.locator(`${SHOWN_CHAT} .assistant`, { hasText: needle }).last()
    await expect(reply).toBeVisible({ timeout: 20_000 })
    return reply
  }

  try {
    const evil = await send('[zzevil](https://secret-1234.evil.example/x)', 'zzevil')
    await expect(evil.locator('a[href^="https://secret-1234.evil.example"]')).toBeVisible()
    await expect.poll(() => seen.some((s) => s.domain === 'secret-1234.evil.example'), { message: 'the renderer asks, the server must answer without a fetch' }).toBe(true)
    const e = seen.find((s) => s.domain === 'secret-1234.evil.example')!
    expect([e.status, e.cc]).toEqual([204, 'no-store'])
    await expect(evil.locator('a img.link-icon')).toHaveCount(0)
    // a fetch (hit or miss) would have left a cache record
    expect(existsSync(join(cache, sha('secret-1234.evil.example')))).toBe(false)

    const ok = await send('[zztrusted](https://trusted.example/p)', 'zztrusted')
    await expect(ok.locator('a[href^="https://trusted.example"] img.link-icon')).toBeVisible({ timeout: 10_000 })
    expect(seen.find((s) => s.domain === 'trusted.example')?.status).toBe(200)
  } finally {
    await api('PUT', '/api/settings', { ...(await api('GET', '/api/settings')), trustedDomains: before.trustedDomains })
  }
})
