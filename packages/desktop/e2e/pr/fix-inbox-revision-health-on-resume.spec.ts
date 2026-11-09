import { expect, test } from '../fixtures'

type Row = { id: string; title: string; summary: string; read: boolean; actionable: boolean; actions?: { id: string; ownerOnly?: boolean }[] }
type Routine = { id: string; paused: boolean; pausedBy?: string }

// Server-side health timers run for real: Resume re-checks after a 15 s debounce, and the boot check lands near the same time, so every wait polls on the outcome.
test('Stop all, Resume: the health reminder lands unread even if the old row was read, and its button resumes the routines', async ({ page, env }) => {
  test.setTimeout(150_000)
  const call = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return (await r.json()) as T
  }
  const main = (await call<{ id: string; isMain?: boolean }[]>('GET', '/api/agents')).find((a) => a.isMain)!.id
  // Yearly cron, so nothing fires during the test.
  const mk = (name: string) => call<{ id: string }>('POST', '/api/routines', { agentId: main, name, prompt: 'p', trigger: { kind: 'cron', cron: '0 4 1 1 *' } }).then((r) => r.id)
  const routine = async (id: string) => (await call<Routine[]>('GET', '/api/routines')).find((r) => r.id === id)!
  const health = async () => (await call<{ items: Row[] }>('GET', '/api/inbox')).items.find((i) => i.id === 'health:daily')
  const stopAndResume = async () => {
    await call('POST', '/api/stop-all')
    await call('POST', '/api/resume') // no body: routines stay paused (E29), and no dialog on the API path
  }
  const waitFor = (ok: (r: Row | undefined) => boolean) => expect.poll(async () => ok(await health()), { timeout: 45_000, intervals: [1000] }).toBe(true)
  const reminder = (r?: Row) => !!r && /Stop all/.test(r.summary) && !r.read && r.actionable && !!r.actions?.some((a) => a.id === 'resume-halt-paused' && a.ownerOnly)

  const r1 = await mk('E2E first')
  await stopAndResume()
  expect(await routine(r1)).toMatchObject({ paused: true, pausedBy: 'halt' })
  await waitFor(reminder)

  // The owner saw it; a second Stop all must still surface it again.
  await call('POST', '/api/inbox/health:daily/read', { read: true })
  expect((await health())!.read).toBe(true)
  const r2 = await mk('E2E second')
  await stopAndResume()
  expect(await routine(r2)).toMatchObject({ paused: true, pausedBy: 'halt' })
  await waitFor(reminder)

  await page.getByRole('button', { name: 'Inbox' }).first().click()
  const row = page.locator('.inbox-row', { hasText: 'Stop all' })
  await expect(row.getByRole('img', { name: 'Unread' })).toBeVisible()
  await row.getByRole('button', { name: 'Resume routines' }).click()
  await expect.poll(async () => [(await routine(r1)).paused, (await routine(r2)).paused], { timeout: 10_000 }).toEqual([false, false])
  await expect(row.getByRole('button', { name: 'Resume routines' })).toHaveCount(0)
})
