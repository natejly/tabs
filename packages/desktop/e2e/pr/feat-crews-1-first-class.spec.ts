import { expect, test } from '../fixtures'

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, {
    method,
    headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
  return r.json()
}

test('crews: plain mode creates, edits, deletes, and reorders a crew', async ({ page, env }) => {
  const name = 'Plain crew'
  try {
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await page.getByRole('option', { name: 'New crew', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'New crew' })
    await dialog.getByRole('textbox', { name: 'Name' }).fill(name)
    await dialog.getByRole('checkbox').first().click()
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(page.getByRole('region', { name: `Crew ${name}` })).toBeVisible()

    const state = await call(env, 'GET', '/api/crews')
    const created = state.crews.find((crew: { name: string }) => crew.name === name)
    const existing = state.crews.find((crew: { id: string }) => crew.id !== created.id)
    const row = page.locator(`.rail [data-id="${created.id}"]`).first()
    await row.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    const rename = page.getByRole('textbox', { name: 'Crew name' })
    await rename.fill('Renamed crew')
    await rename.press('Enter')
    await expect.poll(async () => (await call(env, 'GET', '/api/crews')).crews.some((crew: { id: string; name: string }) => crew.id === created.id && crew.name === 'Renamed crew')).toBe(true)

    await row.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Crew settings…' }).click()
    const settings = page.getByRole('dialog', { name: 'Crew settings' })
    await settings.getByRole('textbox', { name: 'Instructions' }).fill('Coordinate the work.')
    await settings.getByRole('button', { name: /Remove .+ from .+/ }).click()
    await settings.getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(async () => (await call(env, 'GET', '/api/crews')).crews.find((crew: { id: string }) => crew.id === created.id)?.instructions).toBe('Coordinate the work.')
    await expect.poll(async () => (await call(env, 'GET', '/api/crews')).crews.find((crew: { id: string }) => crew.id === created.id)?.memberIds).toEqual([])

    const order = (await call(env, 'GET', '/api/crews')).layout.order as string[]
    const [sourceId, destinationId] = order.indexOf(existing.id) < order.indexOf(created.id) ? [created.id, existing.id] : [existing.id, created.id]
    const source = page.locator(`.rail [data-id="${sourceId}"]`).first()
    const destination = page.locator(`.rail [data-id="${destinationId}"]`).first()
    await page.evaluate((el) => {
      const data = new DataTransfer()
      ;(window as typeof window & { crewDrag?: DataTransfer }).crewDrag = data
      el.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }))
    }, await source.elementHandle())
    await expect(page.locator('.rail-pins')).toBeVisible()
    await page.evaluate(([source, destination]) => {
      const data = (window as typeof window & { crewDrag: DataTransfer }).crewDrag
      destination.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data, clientY: destination.getBoundingClientRect().top }))
      destination.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data, clientY: destination.getBoundingClientRect().top }))
      source.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: data }))
    }, [await source.elementHandle(), await destination.elementHandle()])
    await expect.poll(async () => {
      const next = (await call(env, 'GET', '/api/crews')).layout.order as string[]
      return next.indexOf(sourceId) < next.indexOf(destinationId)
    }).toBe(true)

    await row.click({ button: 'right' })
    await page.getByRole('menuitem', { name: /^Delete crew/ }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: /^Delete crew/ }).click()
    await expect.poll(async () => (await call(env, 'GET', '/api/crews')).crews.some((crew: { id: string }) => crew.id === created.id)).toBe(false)
  } finally {
    const { crews } = await call(env, 'GET', '/api/crews')
    for (const crew of crews.filter((crew: { name: string }) => ['Plain crew', 'Renamed crew'].includes(crew.name))) {
      await call(env, 'DELETE', `/api/crews/${crew.id}?files=delete`)
    }
  }
})
