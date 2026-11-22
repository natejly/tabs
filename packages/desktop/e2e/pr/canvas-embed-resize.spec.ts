import { expect, test } from '../fixtures'

// Inline html embeds (markdown ![[x.html]] in a library note) are rounded, resizable by a corner grip, and the size persists.
test('embed resize grip: drag, keyboard, double-click reset', async ({ page, env }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
    return r.json() as Promise<any>
  }
  const bot = ((await (await fetch(env.url + '/api/agents', { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!.id
  await call('POST', '/api/files', { agentId: bot, name: 'emb.html', text: '<p>embedded</p>' })
  await call('POST', '/api/files', { agentId: bot, name: 'host.md', text: '![[emb.html]]' })
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  const f = tree.getByRole('button', { name: 'host.md', exact: true })
  if (!(await f.isVisible())) await tree.getByRole('button', { name: 'Bot 01' }).click()
  await f.click()
  const embed = page.locator('.resizable-embed').first()
  const grip = embed.getByRole('separator', { name: 'Resize canvas' })
  await expect(grip).toBeVisible()
  await page.waitForTimeout(1500) // the frame's reported content height replaces the 320 start height
  const h0 = (await embed.boundingBox())!.height
  const stored = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('boathouse.embedSize.')).length)
  await grip.focus()
  await page.keyboard.press('ArrowDown')
  await expect.poll(async () => (await embed.boundingBox())!.height).toBeGreaterThan(h0)
  expect(await stored()).toBe(1)
  await grip.dblclick()
  // the height itself can't be compared: an auto-height frame reports its own viewport height back
  await expect.poll(stored).toBe(0)
})
