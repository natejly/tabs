import { boxOf, expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

/** Wide-sidebar rows must be split-screen drag sources (regression: only icon-rail tiles were). Synthetic DragEvents: see tiles.spec.ts. */
for (const dev of [false, true]) {
  test(`wide sidebar row drags into the chat to split (Dev mode ${dev ? 'on' : 'off'})`, async ({ page }) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'General')
    const sw = page.getByRole('switch', { name: 'Dev mode' })
    if ((await sw.getAttribute('aria-checked') === 'true') !== dev) await sw.click()
    await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
    await page.reload()
    await page.locator('.rail.wide').waitFor()
    const row = (n: string) => page.locator('.rail-rows .rail-row', { has: page.locator('b', { hasText: new RegExp(`^${n}$`) }) })
    await row('Bot 01').click()
    const area = page.locator('.chat-area')
    await expect(area).toBeVisible()
    await expect(row('Bot 02')).toHaveAttribute('draggable', 'true')
    const b = await boxOf(area), x = b.x + b.width - 12, y = b.y + b.height / 2
    const src = await row('Bot 02').elementHandle()
    await page.evaluate(([el, x, y]) => {
      const dt = new DataTransfer()
      const fire = (t: Element, type: string) => t.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x as number, clientY: y as number }))
      fire(el as Element, 'dragstart')
      const over = document.elementFromPoint(x as number, y as number)!
      fire(over, 'dragenter'); fire(over, 'dragover')
      ;(window as unknown as { __over: Element }).__over = over
      ;(window as unknown as { __fire: typeof fire }).__fire = fire
    }, [src, x, y] as const)
    await expect(page.locator('.tile-drop-preview')).toHaveAttribute('data-zone', 'right')
    // (the lone pane is a solo workbench pane now and carries no .drop-target class: the preview above is the drop signal)
    await page.evaluate(([el]) => {
      const w = window as unknown as { __over: Element; __fire: (t: Element, type: string) => void }
      w.__fire(w.__over, 'drop'); w.__fire(el as Element, 'dragend')
    }, [src] as const)
    await expect(page.locator('.tile')).toHaveCount(2)
  })
}

/** Right-click menu on sidebar Bots: the same full list with Dev mode on or off. */
const wide = async (page: import('@playwright/test').Page, dev: boolean) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'General')
  const sw = page.getByRole('switch', { name: 'Dev mode' })
  if ((await sw.getAttribute('aria-checked') === 'true') !== dev) await sw.click()
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
  await page.reload()
  await page.locator('.rail.wide').waitFor()
}
const rowOf = (page: import('@playwright/test').Page, n: string) => page.locator('.rail-rows .rail-row', { has: page.locator('b', { hasText: new RegExp(`^${n}$`) }) })
const item = (page: import('@playwright/test').Page, n: string | RegExp) => page.getByRole('menuitem', { name: n })

for (const dev of [false, true]) {
  test(`Bot row context menu has every action (Dev mode ${dev ? 'on' : 'off'})`, async ({ page }) => {
    await wide(page, dev)
    await rowOf(page, 'Bot 11').click({ button: 'right' })
    for (const l of ['Edit', 'Mark as unread', 'Pin', ...(dev ? ['Move to crew'] : []), 'New chat', 'Hide from sidebar', 'Archive…', 'Replace…', 'Delete']) await expect(item(page, l).first()).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Copy ID' })).toHaveCount(dev ? 1 : 0)
    await expect(page.getByRole('menuitem', { name: 'Move to crew' })).toHaveCount(dev ? 1 : 0)
    await expect(item(page, 'Delete')).toHaveClass(/danger/)
  })
}

test('menu actions: unread, pin, replace, hide, two-step delete', async ({ page, env }) => {
  // The worker shares its Bots with every later spec, so this one deletes a Bot of its own (not env.throwaway) and puts the others back.
  const api = (method: string, path: string, body?: unknown) => fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => r.json() as Promise<any>)
  const doomed = (await api('POST', '/api/agents', { name: 'Doomed' })).id as string
  const named = async (n: string) => ((await api('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === n)!.id
  try {
  await wide(page, false)
  await rowOf(page, 'Bot 01').click()
  await rowOf(page, 'Bot 11').click({ button: 'right' })
  await item(page, 'Mark as unread').click()
  await expect(rowOf(page, 'Bot 11').locator('.unread-dot')).toBeVisible()
  await rowOf(page, 'Bot 11').click({ button: 'right' })
  await item(page, 'Pin').click()
  await expect(page.locator('.rail-sec', { has: page.locator('.rail-sec-head', { hasText: /^Pinned$/ }) }).locator('.rail-row', { hasText: 'Bot 11' })).toBeVisible()
  await rowOf(page, 'Bot 11').first().click({ button: 'right' })
  await item(page, 'Unpin').click()
  await rowOf(page, 'Bot 12').click({ button: 'right' })
  await item(page, 'Replace…').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await rowOf(page, 'Bot 13').click({ button: 'right' })
  await item(page, 'Hide from sidebar').click()
  await expect(rowOf(page, 'Bot 13')).toHaveCount(0)
  await rowOf(page, 'Doomed').click({ button: 'right' })
  await item(page, 'Delete').click()
  await expect(item(page, /^Delete Doomed\? Click to confirm/)).toBeVisible()
  await item(page, /^Delete Doomed\?/).click()
  await expect(rowOf(page, 'Doomed')).toHaveCount(0)
  } finally {
    await api('DELETE', `/api/agents/${doomed}`).catch(() => {})
    await api('PATCH', `/api/agents/${await named('Bot 13')}`, { hidden: false })
    await api('PATCH', `/api/agents/${await named('Bot 11')}`, { markedUnread: false })
  }
})
