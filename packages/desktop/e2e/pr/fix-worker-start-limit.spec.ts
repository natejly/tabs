import { readFileSync, writeFileSync } from 'node:fs'
import { expect, shownChat, test } from '../fixtures'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
let before = ''
test.beforeEach(({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(({ env }) => { writeFileSync(env.fakeScript, before) })

const BOT = 'Bot 11'
const NOTICE = 'Paused: many background jobs in a row. Say continue to keep going.'

// The shipped limit, not a shrunk one: a Bot that starts the next worker on every result is stopped by the server, and the chat says so once.
test('a Bot that keeps starting workers is paused after 40, with one line in the chat, and goes on when the owner writes', async ({ page, env }) => {
  test.skip(test.info().project.name !== 'large-dark', 'server behaviour: one size is enough')
  test.setTimeout(240_000)
  const get = (path: string) => fetch(env.url + path, { headers: { authorization: `Bearer ${env.token}` } }).then((r) => r.json() as Promise<any>)
  const id = ((await get('/api/agents')) as { id: string; name: string }[]).find((a) => a.name === BOT)!.id
  const workers = async () => ((await get(`/api/tasks?agentId=${id}`)) as { kind: string; agentId: string; status: string }[]).filter((t) => t.kind === 'subagent' && t.agentId === id)
  writeFileSync(env.fakeScript, JSON.stringify({
    child: { match: 'you are a subagent working for', tool: 'task', input: {}, reply: 'One pass done.' }, // first: the job text below also holds the next match
    chain: { match: 'polish the page', tool: 'task', input: { description: 'Polish the page', prompt: 'Do one more pass.' } },
    ...JSON.parse(before),
  }))
  await page.keyboard.press(`${mod}+k`)
  await page.locator('.palette input').fill(BOT)
  await page.keyboard.press('Enter')
  const { root: chat, box } = shownChat(page)
  await box.fill('Keep going: polish the page')
  await box.press('Enter')

  const notice = chat.locator('.notice', { hasText: NOTICE })
  await expect(notice).toBeVisible({ timeout: 180_000 })
  await page.waitForTimeout(2000) // the last result has woken the Bot by now
  expect((await workers()).map((t) => t.status)).toEqual(Array(40).fill('done'))
  await expect(notice).toHaveCount(1)

  await box.fill('Continue: polish the page')
  await box.press('Enter')
  await expect.poll(async () => (await workers()).length, { timeout: 30_000 }).toBeGreaterThan(40)
  writeFileSync(env.fakeScript, before) // let the chain end here
})
