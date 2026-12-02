import { expect, test } from '../fixtures'

// The sidebar's per-row status dots lived on the wide (dragged-out) rows, which are gone with the resizable rail; status now shows on the tile (mood, count bubble) and in its tooltip.
type Env = { url: string; token: string }
const call = (env: Env, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
    return r.json() as Promise<any>
  })

test('Bench row actions: hidden at rest, shown on hover and on keyboard focus (still in the tab order)', async ({ page, env }) => {
  const parked = (await call(env, 'GET', '/api/agents') as { id: string; name: string }[]).find((a) => a.name === 'Throwaway')!
  await call(env, 'POST', `/api/agents/${parked.id}/archive`, { archived: true })
  try {
    await page.keyboard.press('ControlOrMeta+Alt+Shift+d')
    await expect(page.getByText('Dev mode on')).toBeVisible()
    await page.locator('.rail').waitFor()
    await page.locator('.rail-bench[data-id="bench"]').click()
    const rowEl = page.locator('.bench-row').filter({ hasText: 'Throwaway' })
    const actions = rowEl.locator('.bench-actions')
    const op = () => actions.evaluate((e) => getComputedStyle(e).opacity)
    await expect(rowEl).toBeVisible()
    await page.mouse.move(2, 2)
    await expect.poll(op).toBe('0')
    expect(await actions.evaluate((e) => getComputedStyle(e).display)).not.toBe('none')
    await rowEl.hover()
    await expect.poll(op).toBe('1')
    await page.mouse.move(2, 2)
    await expect.poll(op).toBe('0')
    await rowEl.locator('.bench-open').focus()
    await page.keyboard.press('Tab') // into the hidden actions: focus-within reveals them
    await expect(actions.getByRole('button').first()).toBeFocused()
    await expect.poll(op).toBe('1')
  } finally {
    await call(env, 'POST', `/api/agents/${parked.id}/archive`, { archived: false }).catch(() => {})
  }
})
