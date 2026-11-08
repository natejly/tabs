import { expect, test } from '../fixtures'

// A settings write whose reply never reaches the page (window reloaded, connection dropped) may still have been applied. The old
// rollback PUT then wrote the pre-change values over it: the server ended on the old autonomy while the owner had picked the new one.
test('Autonomy: a save whose reply is lost is not rolled back on the server', async ({ page, env }) => {
  const get = async () => (await (await fetch(env.url + '/api/settings', { headers: { authorization: `Bearer ${env.token}` } })).json()).autonomy
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Autonomy', exact: true }).click()
  await expect(page.getByLabel('Autonomy level')).toHaveValue('high')
  await page.evaluate(() => { // let the PUT reach the server, then fail it for the caller
    const real = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const r = await real(input, init)
      if ((init?.method ?? 'GET') === 'PUT' && String(input instanceof Request ? input.url : input).endsWith('/api/settings')) throw new TypeError('Failed to fetch')
      return r
    }
  })
  await page.getByLabel('Autonomy level').selectOption('careful')
  await expect.poll(get).toBe('careful')
  await page.waitForTimeout(1000) // a rollback PUT would land well inside this
  expect(await get()).toBe('careful')
  await expect(page.getByLabel('Autonomy level')).toHaveValue('careful') // the UI resyncs from the server
  await page.reload(); await page.locator('.rail').waitFor() // also drops the fetch wrapper
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Autonomy', exact: true }).click()
  await page.getByLabel('Autonomy level').selectOption('high')
  await expect.poll(get).toBe('high')
})
