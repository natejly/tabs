import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Locator, Page } from '@playwright/test'
import { deleteBotsItCreates, expect, openBotChat, setMainSize, SHOWN_CHAT, shownChat, stubApi, test } from '../fixtures'
import { openSessionTab } from '../stage'

// The "Waiting on ..." row above the message box: a coding session's (real server and routes, fake engine: "agents N", "commands N", "monitors N", "workflow N", "stuck commands N", "fgcommand") and a Bot chat's (scripted background workers).
const SHOTS = process.env.SHOTS_DIR // optional: the QA screenshot folder (not committed)
test.describe.configure({ timeout: 180_000 })
deleteBotsItCreates()

const mkRepo = () => { const d = join(mkdtempSync(join(tmpdir(), 'cc-waiting-')), 'waiting-repo'); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: r.status, body: await r.json().catch(() => ({})) as any }
}
const shot = async (page: Page, name: string, project: string) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, `${name}-${project}.png`) }) }

async function session(page: Page, env: { url: string; token: string }) {
  const sid = (await call(env, 'POST', '/api/claude-code/sessions', { engine: 'claude-code', path: mkRepo(), workspace: 'current', prompt: 'start' })).body.id as string
  await openSessionTab(page, sid)
  const tab = page.getByTestId('code-session')
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.', { timeout: 30_000 })
  const over = page.locator('.cs-chat.over') // in a small window the Bot chat lies over the tab
  await expect(async () => { if (await over.count()) await page.keyboard.press('Escape'); await expect(over).toHaveCount(0, { timeout: 500 }) }).toPass()
  const take = tab.getByRole('button', { name: 'Take over' })
  if (await take.isVisible().catch(() => false)) await take.click()
  await expect(tab.getByLabel('Message to the session')).toBeEnabled()
  const say = async (text: string, steer = false) => { expect((await call(env, 'POST', `/api/claude-code/sessions/${sid}/send`, { text, ...(steer ? { steer } : {}) })).status).toBe(200) }
  return { sid, tab, say, row: tab.getByTestId('bgwork-row'), what: tab.getByTestId('bgwork-what'), list: page.getByRole('dialog', { name: 'Background work' }), item: (n: string) => page.getByTestId('bgwork-item').filter({ hasText: n }) }
}
/** Where the message box starts, and how far above it the transcript ends (its whole column: the last row in it is another one each time). */
const place = async (box: Locator, lane: Locator) => { const b = (await box.boundingBox())!, l = (await lane.boundingBox())!; return { box: Math.round(b.y), gap: Math.round(b.y - l.y - l.height) } }

test('a coding session: counts by kind, Details, stop one, stop all after one question, and gone without a jump', async ({ page, env }, info) => {
  const { sid, tab, say, row, what, list, item } = await session(page, env)
  const box = tab.getByTestId('ct-composer'), lane = tab.locator('.ct-lane')
  await expect(row).toHaveCount(0)
  await say(Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n\n')) // more than the window holds, so the transcript rests on its last line
  await expect(tab.locator('.ct-scroll')).toContainText('line 60')
  await expect.poll(() => tab.locator('.ct-scroll').evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollHeight - el.scrollTop - el.clientHeight < 2)).toBe(true)
  const before = await place(box, lane)

  await say('agents 2')
  await expect(what).toHaveText('Waiting on 2 subagents', { timeout: 20_000 })
  await say('commands 1')
  await expect(what).toHaveText('Waiting on 2 subagents and 1 command', { timeout: 20_000 })
  await expect(tab.getByTestId('bgwork-now')).toHaveText('Fake command 1') // the newest one
  await say('monitors 2')
  await expect(what).toHaveText('Waiting on 2 subagents, 1 command and 2 monitors', { timeout: 20_000 })
  await expect(tab.getByTestId('bgwork-status')).toHaveText('Waiting on 2 subagents, 1 command and 2 monitors') // said once it settles
  await expect(tab.getByText(/agents? running|^Running: /)).toHaveCount(0) // one place says it, not three
  await expect.poll(() => place(box, lane), { message: 'the box and the end of the transcript are where they were' }).toEqual(before)
  await shot(page, 'coding-row', info.project.name)

  const draft = tab.getByLabel('Message to the session')
  await draft.fill('half a thought')

  await test.step('Details: one line each, with kind, time and Stop', async () => {
    await row.getByRole('button', { name: 'Details' }).click()
    await expect(list.getByTestId('bgwork-item')).toHaveCount(5)
    await expect(item('Fake monitor 1')).toHaveAttribute('data-kind', 'monitor')
    await expect(item('Fake command 1')).toContainText('Command')
    await expect(item('Fake command 1')).toContainText(/\d+s/)
    await shot(page, 'coding-details', info.project.name)
    await page.keyboard.press('Escape')
    await expect(list).toHaveCount(0)
    await expect(row.getByRole('button', { name: 'Details' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(list).toBeVisible()
  })

  await test.step('stop one: only that one', async () => {
    await item('Fake monitor 1').getByTestId('bgwork-item-stop').click()
    await expect(item('Fake monitor 1').getByTestId('bgwork-item-stop')).toHaveText('Stopping') // until it has really ended
    await expect(item('Fake monitor 1')).toHaveCount(0, { timeout: 20_000 })
    await expect(what).toHaveText('Waiting on 2 subagents, 1 command and 1 monitor')
    await expect(list).toBeVisible()
    await page.keyboard.press('Escape')
  })

  await test.step('a reload shows the same', async () => {
    await page.reload()
    await page.locator('.rail').waitFor()
    if (!(await tab.isVisible().catch(() => false))) await openSessionTab(page, sid)
    await expect(what).toHaveText('Waiting on 2 subagents, 1 command and 1 monitor', { timeout: 30_000 })
    await expect(draft).toHaveValue('half a thought')
  })

  await test.step('stop all: asked once, naming them; the session and the draft stay', async () => {
    await row.getByRole('button', { name: 'Stop all background work' }).click()
    const ask = page.getByRole('alertdialog')
    await expect(ask).toContainText('Stop 2 subagents, 1 command and 1 monitor?')
    await shot(page, 'coding-ask', info.project.name)
    await ask.getByRole('button', { name: 'Cancel' }).click()
    await expect(what).toHaveText('Waiting on 2 subagents, 1 command and 1 monitor')
    await row.getByRole('button', { name: 'Stop all background work' }).focus()
    await page.keyboard.press('Enter')
    await ask.getByRole('button', { name: 'Stop 4' }).focus()
    await page.keyboard.press('Enter')
    await expect(row.getByTestId('bgwork-stop')).toHaveText('Stopping')
    await expect(row).toHaveCount(0, { timeout: 20_000 })
    await expect(tab.locator('.bgwork'), 'the keyboard keeps its place when the row goes').toBeFocused()
    await expect(tab.getByTestId('bgwork-status')).toHaveText('')
    await expect(draft).toHaveValue('half a thought')
    await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${sid}`)).body.live).toBe(true)
    await expect.poll(() => place(box, lane)).toEqual(before)
  })
})

test('one thing running stops without a question; one that will not stop says so and can be tried again; the end of the process clears the row', async ({ page, env }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: 'status of 400' }) // the refused stop
  const { sid, tab, say, row, what } = await session(page, env)
  await say('commands 1')
  await expect(what).toHaveText('Waiting on 1 command', { timeout: 20_000 })
  await row.getByRole('button', { name: 'Stop all background work' }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(row).toHaveCount(0, { timeout: 20_000 })

  await say('stuck commands 1')
  await expect(what).toHaveText('Waiting on 1 command', { timeout: 20_000 })
  await row.getByRole('button', { name: 'Stop all background work' }).click()
  await expect(tab.getByTestId('bgwork-failed')).toHaveText('Could not stop Fake stuck command 1')
  await shot(page, 'coding-failed', info.project.name)
  await expect(row.getByRole('button', { name: 'Stop all background work' })).toHaveText('Stop')

  // another session cannot stop it, nor can this one stop what it does not have
  const other = (await call(env, 'POST', '/api/claude-code/sessions', { engine: 'claude-code', path: mkRepo(), workspace: 'current', prompt: 'other' })).body.id as string
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${other}`)).body.live, { timeout: 20_000 }).toBe(true)
  expect((await call(env, 'POST', `/api/claude-code/sessions/${other}/control`, { op: 'stopTask', value: 'fc-stuck1' })).status).toBe(404)
  await call(env, 'POST', `/api/claude-code/sessions/${other}/stop`)

  await call(env, 'POST', `/api/claude-code/sessions/${sid}/stop`)
  await expect(row).toHaveCount(0, { timeout: 20_000 })
})

test('a command the turn waits for is not background work; a workflow is one thing, its own agents inside it', async ({ page, env }) => {
  const { tab, say, row, what, item } = await session(page, env)
  await say('workflow 3')
  await expect(what).toHaveText('Waiting on 1 workflow', { timeout: 20_000 })
  await expect(tab.getByTestId('bgwork-now')).toHaveText('fake-flow')
  await say('agents 1')
  await expect(what).toHaveText('Waiting on 1 subagent and 1 workflow', { timeout: 20_000 })
  await say('fgcommand')
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session got: fgcommand', { timeout: 20_000 })
  await page.waitForTimeout(800) // past a re-read
  await expect(what).toHaveText('Waiting on 1 subagent and 1 workflow')

  // what the old pill could do: list the agents with their models, jump to one in the transcript, open its tab
  await row.getByRole('button', { name: 'Details' }).click()
  await expect(item('Fake agent 1')).toContainText(/\(inherited\)/)
  await item('Fake agent 1').getByRole('button', { name: 'Show Fake agent 1 in the transcript' }).click()
  await expect(page.getByRole('dialog', { name: 'Background work' })).toHaveCount(0)
  await expect(tab.locator('.tl-agent[data-agent-id="fa-1"]')).toBeInViewport()
  await row.getByRole('button', { name: 'Details' }).click()
  await item('Fake agent 1').getByTestId('bgwork-open').click()
  await expect(page.getByRole('tab', { name: /Fake agent 1/ })).toBeVisible({ timeout: 15_000 })
})

test('the row keeps Details and Stop on screen at a narrow width', async ({ page, env }, info) => {
  const { tab, say, row, what, list } = await session(page, env)
  await say('agents 8'); await say('commands 1'); await say('monitors 2')
  await expect(what).toHaveText('Waiting on 8 subagents, 1 command and 2 monitors', { timeout: 20_000 })
  await shot(page, 'coding-eight', info.project.name)
  await setMainSize(env.app, page, 420, 760)
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(420)
  await expect.poll(async () => { const b = await row.boundingBox(); return b ? b.x + b.width : Infinity }, { message: 'the tab follows the window' }).toBeLessThanOrEqual(420) // a frame or two after the window itself
  const r = (await row.boundingBox())!, stop = (await row.getByTestId('bgwork-stop').boundingBox())!, more = (await row.getByTestId('bgwork-details').boundingBox())!, box = (await tab.getByTestId('ct-composer').boundingBox())!
  expect(stop.x + stop.width).toBeLessThanOrEqual(r.x + r.width + 0.5)
  expect(more.x + more.width).toBeLessThanOrEqual(stop.x + 0.5)
  expect(r.x + r.width).toBeLessThanOrEqual(420)
  expect(Math.round(r.height)).toBe(24)
  expect(r.y + r.height).toBeLessThanOrEqual(box.y)
  await shot(page, 'coding-narrow', info.project.name)
  await row.getByRole('button', { name: 'Details' }).click()
  const l = (await list.boundingBox())!
  expect(l.x).toBeGreaterThanOrEqual(0); expect(l.x + l.width).toBeLessThanOrEqual(420)
  await shot(page, 'coding-narrow-details', info.project.name)
})

test('a Bot chat: its background workers in the same row, one place only; stop one, stop all, and nothing jumps', async ({ page, env }, info) => {
  await call(env, 'POST', '/api/agents', { name: 'Waiting Bot' })
  await page.reload()
  await page.locator('.rail').waitFor()
  const before = readFileSync(env.fakeScript, 'utf8')
  const slow = (d: string) => ({ tool: 'task', input: { description: d, prompt: `slowhelper: ${d}`, background: true } })
  writeFileSync(env.fakeScript, JSON.stringify({
    ...JSON.parse(before),
    'waiting-parent': { match: 'start three helpers', steps: [slow('Read the reviews'), slow('Compare the prices'), slow('Draft the summary')] },
    'waiting-slow': { match: 'slowhelper', reply: 'Still digging.', holdMs: 600_000 },
  }, null, 2))
  try {
    await openBotChat(page, 'Waiting Bot')
    const { box, transcript } = shownChat(page), chat = page.locator(SHOWN_CHAT), row = chat.getByTestId('bgwork-row'), what = chat.getByTestId('bgwork-what')
    await box.fill('hello'); await box.press('Enter')
    await expect(chat.locator('.assistant').filter({ hasText: 'hello' })).toBeVisible({ timeout: 30_000 }) // the reply, not the greeting: until then a slow start can still show "waiting for the connection" over the box
    await expect(chat.locator('[data-chat-dock]')).toHaveCount(0)
    await expect(row).toHaveCount(0)
    const top = async () => Math.round((await chat.locator('form.composer').boundingBox())!.y)
    await expect.poll(async () => { const a = await top(); await page.waitForTimeout(300); return a === await top() }).toBe(true)
    const under = () => transcript.evaluate((el) => getComputedStyle(el).paddingBottom)
    await expect.poll(async () => { const a = await under(); await page.waitForTimeout(300); return a === await under() }).toBe(true)
    const y = await top(), room = await under()

    await box.fill('start three helpers'); await box.press('Enter')
    await expect(what).toHaveText('Waiting on 3 subagents', { timeout: 40_000 })
    await expect(chat.locator('.typing-row .status-link')).toHaveCount(0) // the old line that named the newest worker
    await expect.poll(top).toBe(y)
    await expect.poll(under, { message: 'the room under the last line' }).toBe(room)
    await box.fill('a draft')
    await shot(page, 'bot-row', info.project.name)

    await row.getByRole('button', { name: 'Details' }).click()
    const item = (n: string) => page.getByTestId('bgwork-item').filter({ hasText: n })
    await expect(page.getByTestId('bgwork-item')).toHaveCount(3)
    await shot(page, 'bot-details', info.project.name)
    await item('Read the reviews').getByTestId('bgwork-item-stop').click()
    await expect(what).toHaveText('Waiting on 2 subagents', { timeout: 20_000 })
    await item('Compare the prices').getByTestId('bgwork-open').click()
    await expect(page.getByRole('region', { name: /Conversation: Compare the prices/ })).toBeVisible({ timeout: 15_000 })
    await openBotChat(page, 'Waiting Bot')

    await row.getByRole('button', { name: 'Stop all background work' }).click()
    await page.getByRole('alertdialog', { name: 'Stop 2 subagents?' }).getByRole('button', { name: 'Stop 2' }).click()
    await expect(row).toHaveCount(0, { timeout: 20_000 })
    await expect(box).toHaveValue('a draft')
    await expect.poll(top).toBe(y)
  } finally { writeFileSync(env.fakeScript, before) }
})

test('a Bot chat: a stop its computer has not confirmed reads the same here, after a reload and in Details, however long it takes', async ({ page, env }, info) => {
  const bot = (await call(env, 'POST', '/api/agents', { name: 'Waiting Box Bot' })).body.id as string
  // no container runs here: the job is stubbed, and what the server would say about it comes over the app's own event stream
  let job: Record<string, unknown> = { id: 'box-job', agentId: bot, kind: 'shell', title: 'npm run dev', status: 'running', where: 'box', pid: 4242, startedAt: Date.now() - 90_000 }, stops = 0
  await stubApi(page, /^\/api\/tasks(\/box-job\/cancel)?$/, ({ method }) => (method === 'POST' ? (stops++, { json: { cancelled: true } }) : { json: [job] }))
  await page.addInitScript(() => { const Real = window.EventSource, all: EventSource[] = ((window as any).__streams = []); window.EventSource = class extends Real { constructor(u: string | URL, o?: EventSourceInit) { super(u, o); all.push(this) } } })
  const say = async (over: Record<string, unknown>) => { job = { ...job, ...over }; await page.evaluate((d) => { for (const s of (window as any).__streams) if (s.readyState === 1) s.dispatchEvent(new MessageEvent('task', { data: d })) }, JSON.stringify(job)) }
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBotChat(page, 'Waiting Box Bot')
  const row = page.locator(SHOWN_CHAT).getByTestId('bgwork-row'), stop = row.getByTestId('bgwork-stop'), failed = row.getByTestId('bgwork-failed'), item = page.getByTestId('bgwork-item')
  const again = async () => { await page.reload(); await expect(page.locator(`${SHOWN_CHAT} textarea[placeholder^="Message Waiting Box Bot"]`)).toBeVisible({ timeout: 20_000 }) } // the open chat survives a reload
  await expect(row).toContainText('Waiting on 1 command')
  await expect(stop).toHaveText('Stop')

  await stop.click()
  await expect(stop).toHaveText('Stopping')
  await say({ stoppingAt: Date.now() })
  await page.waitForTimeout(11_000) // past the row's own patience (10 s): the server is still at it
  await expect(stop).toHaveText('Stopping')
  await expect(stop).toHaveAttribute('aria-disabled', 'true')
  await expect(failed).toHaveCount(0)

  await say({ stopFailedAt: Date.now() })
  await expect(failed).toHaveText('May still be running: npm run dev')
  await expect(stop).toHaveText('Stop')
  await again()
  await expect(failed).toHaveText('May still be running: npm run dev')
  await shot(page, 'bot-unconfirmed', info.project.name)
  await row.getByRole('button', { name: 'Details' }).click()
  await expect(item).toContainText('May still be running')
  await shot(page, 'bot-unconfirmed-details', info.project.name)

  await item.getByTestId('bgwork-item-stop').click() // ask again: the server tries now
  await expect(item.getByTestId('bgwork-item-stop')).toHaveText('Stopping')
  await expect(item).not.toContainText('May still be running')
  expect(stops).toBe(2)
  await say({ stopFailedAt: undefined })
  await again()
  await expect(stop, 'a stop under way is one after a reload too').toHaveText('Stopping')
  await say({ stoppingAt: undefined, status: 'cancelled' })
  await expect(row).toHaveCount(0)

  // two that end by themselves while the question about them is up: there is no Stop left to give the keyboard back to
  await say({ id: 'box-job-2', status: 'running' })
  await say({ id: 'box-job-3' })
  await expect(row).toContainText('Waiting on 2 commands')
  await stop.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await say({ status: 'done' })
  await say({ id: 'box-job-2' })
  await expect(row).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator(SHOWN_CHAT).locator('.bgwork')).toBeFocused()
})

test('a Bot chat: a banner, the chat rules and the plan over the row keep room of their own, and the row still moves nothing', async ({ page, env }, info) => {
  await call(env, 'POST', '/api/agents', { name: 'Waiting Rules Bot' })
  await stubApi(page, /^\/api\/agents\/[^/]+\/chat-rules$/, () => ({ json: [{ id: 'r1', label: 'Run commands' }] }))
  await stubApi(page, /^\/api\/agents\/[^/]+\/chatprefs$/, async ({ method, path }) => (method === 'GET' ? { json: { ...(await call(env, 'GET', path)).body, usable: false } } : undefined)) // "This chat's model is no longer connected"
  await page.reload()
  await page.locator('.rail').waitFor()
  const before = readFileSync(env.fakeScript, 'utf8')
  const plan = { todos: ['Find the set', 'Read it', 'Write it up'].map((content, i) => ({ id: `c${i}`, content, status: i ? 'pending' : 'in_progress' })) }
  writeFileSync(env.fakeScript, JSON.stringify({
    ...JSON.parse(before),
    'rules-long': { match: 'a long answer', reply: Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join('\n\n') }, // more than the window holds
    'rules-help': { match: 'start one helper', steps: [{ tool: 'task', input: { description: 'Dig', prompt: 'rulesslow: dig', background: true } }] },
    'rules-slow': { match: 'rulesslow', reply: 'Still digging.', holdMs: 600_000 },
    'rules-plan': { match: 'make a plan', steps: [{ tool: 'todo_write', input: plan }, { tool: 'todo_write', holdMs: 60_000, input: plan }] },
  }, null, 2))
  try {
    await openBotChat(page, 'Waiting Rules Bot')
    const { box, transcript } = shownChat(page), chat = page.locator(SHOWN_CHAT), row = chat.getByTestId('bgwork-row'), chips = chat.locator('.chat-rules'), dock = chat.locator('.sp-dock'), banner = chat.getByTestId('composer-banners')
    /** With the transcript at its end: where the last thing in it ends, and where the first thing docked over the message box starts. */
    const ends = async () => {
      await transcript.evaluate((el) => { el.scrollTop = el.scrollHeight })
      return chat.evaluate((c) => {
        const last = [...c.querySelectorAll('.transcript-col :is(p, .bubble, .typing-row, .activity-line)')].map((e) => e.getBoundingClientRect()).filter((r) => r.height).reduce((a, r) => Math.max(a, r.bottom), 0)
        return { last: Math.round(last), docked: Math.round(Math.min(...[...c.querySelectorAll('.composer-banners, .chat-rules, .sp-dock, .bgwork-row')].map((e) => e.getBoundingClientRect().top))) }
      })
    }
    const still = async () => { let a = await ends(); await expect.poll(async () => { const b = await ends(), same = a.last === b.last && a.docked === b.docked; a = b; return same }, { intervals: [400] }).toBe(true); return a }
    await box.fill('a long answer'); await box.press('Enter')
    await expect(chat.getByText('line 40')).toBeVisible({ timeout: 30_000 })
    await box.fill('start one helper'); await box.press('Enter')
    await expect(row).toBeVisible({ timeout: 40_000 })
    await expect(chips).toBeVisible()
    await expect(banner).toBeVisible()
    const warned = await still()
    await shot(page, 'bot-banner-rules-row', info.project.name)
    expect(warned.docked, 'the banner is below the last line').toBeGreaterThanOrEqual(warned.last)
    await banner.getByRole('button', { name: 'Dismiss' }).click()
    await expect(banner).toHaveCount(0)
    const on = await still()
    await shot(page, 'bot-rules-row', info.project.name)
    expect(on.docked, 'the chips are below the last line').toBeGreaterThanOrEqual(on.last)

    await row.getByRole('button', { name: 'Stop all background work' }).click()
    await expect(row).toHaveCount(0, { timeout: 20_000 })
    const off = await still()
    expect(off.last, 'the text stays where it was').toBe(on.last)
    await shot(page, 'bot-rules', info.project.name)

    await box.fill('make a plan'); await box.press('Enter')
    await expect(dock).toBeVisible({ timeout: 30_000 })
    const planned = await still()
    await shot(page, 'bot-rules-plan', info.project.name)
    expect(planned.docked, 'the chips and the plan are below the last line').toBeGreaterThanOrEqual(planned.last)
    await dock.locator('.sp-bar').click()
    await expect(dock).toHaveClass(/open/)
    const open = await still()
    expect(open.docked, 'and so is the opened plan').toBeGreaterThanOrEqual(open.last)
  } finally { writeFileSync(env.fakeScript, before) }
})

test('a read-only chat, which has no message box, says it too, on its last line, and only about its own work', async ({ page, env }, info) => {
  const bot = (await call(env, 'POST', '/api/agents', { name: 'Waiting Old Bot' })).body.id as string
  const db = new (createRequire(join(dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('better-sqlite3'))(join(env.root, 'data', 'server.db'))
  const now = Date.now()
  db.prepare('INSERT INTO bot_threads(id, agent_id, data) VALUES(?,?,?)').run('waiting-old-1', bot, JSON.stringify({ id: 'waiting-old-1', agentId: bot, title: 'Planning the offsite', createdAt: now - 9e6, lastActivityAt: now - 8e6 }))
  for (let i = 1; i <= 40; i++) { const seq = 9_100_000 + i, body = { kind: 'assistant_text', text: `Point ${i}`, streaming: false }; db.prepare('INSERT INTO entries(entry_id, agent_id, session_id, seq, updated_seq, kind, data) VALUES(?,?,?,?,?,?,?)').run(`waiting-old-e${i}`, bot, 'waiting-old-1', seq, seq, 'assistant_text', JSON.stringify({ seq, updatedSeq: seq, entryId: `waiting-old-e${i}`, agentId: bot, sessionId: 'waiting-old-1', body, createdAt: now - 9e6 + i, updatedAt: now - 9e6 + i })) }
  db.close()
  let jobs = [{ id: 'old-job', agentId: bot, sessionId: 'waiting-old-1', kind: 'shell', title: 'npm run dev', status: 'running', startedAt: now - 90_000 }]
  let asked = 0
  await stubApi(page, /^\/api\/tasks(\/old-job\/cancel)?$/, ({ method }) => (method === 'POST' ? (asked++, { json: { cancelled: true } }) : { json: jobs }))
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBotChat(page, 'Waiting Old Bot')
  await expect(page.locator(SHOWN_CHAT).getByTestId('bgwork-row'), 'not the open chat\'s work').toHaveCount(0)
  await page.getByTestId('chat-identity').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: /Past threads/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /Planning the offsite/ }).click()
  const old = page.locator('.stage-item[data-kind="history"]:not(.kept)'), row = old.getByTestId('bgwork-row')
  await expect(row).toContainText('Waiting on 1 command')
  await expect(old.getByRole('textbox', { name: 'Message' })).toHaveCount(0)
  const last = old.getByText('Point 40', { exact: true })
  await last.scrollIntoViewIfNeeded()
  const pane = (await old.boundingBox())!, r = (await row.boundingBox())!, text = (await old.locator('.transcript-col').boundingBox())!, l = (await last.boundingBox())!
  expect(Math.round(pane.y + pane.height - r.y - r.height), 'on the last line of the pane').toBeLessThanOrEqual(12)
  expect([Math.round(r.x), Math.round(r.width)], 'as wide as the text').toEqual([Math.round(text.x), Math.round(text.width)])
  expect(l.y + l.height, 'the last message ends above it').toBeLessThanOrEqual(r.y)
  await shot(page, 'readonly-row', info.project.name)
  await row.getByRole('button', { name: 'Details' }).click()
  await expect(page.getByTestId('bgwork-item')).toContainText('npm run dev')
  await page.keyboard.press('Escape')
  await row.getByTestId('bgwork-stop').click()
  await expect(row.getByTestId('bgwork-stop')).toHaveText('Stopping')
  expect(asked).toBe(1)
  jobs = []
  await page.reload()
  await page.locator('.rail').waitFor()
  await expect(page.getByTestId('bgwork-row')).toHaveCount(0)
})

test('Dev mode: an open worker log follows the output', async ({ page, env }, info) => {
  await call(env, 'POST', '/api/agents', { name: 'Waiting Log Bot' })
  await page.evaluate(() => (window as any).desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({
    ...JSON.parse(before),
    'waiting-log-parent': { match: 'start a logged helper', steps: [{ tool: 'task', input: { description: 'Logged helper', prompt: 'loghelper: dig', background: true } }] },
    'waiting-log-slow': { match: 'loghelper', reply: 'Still digging.', holdMs: 600_000 },
  }, null, 2))
  try {
    await openBotChat(page, 'Waiting Log Bot')
    const { box } = shownChat(page), row = page.locator(SHOWN_CHAT).getByTestId('bgwork-row')
    await box.fill('start a logged helper'); await box.press('Enter')
    await expect(row.getByTestId('bgwork-what')).toHaveText('Waiting on 1 subagent', { timeout: 40_000 })
    const file = ((await call(env, 'GET', '/api/tasks')).body as { title: string; logPath: string }[]).find((t) => t.title === 'Logged helper')!.logPath
    expect(file.startsWith(env.root), 'the throwaway server\'s own log').toBe(true)
    await row.getByRole('button', { name: 'Details' }).click()
    const item = page.getByTestId('bgwork-item').filter({ hasText: 'Logged helper' }), log = item.locator('.bgwork-log')
    await item.getByTestId('bgwork-log').click()
    await expect(log).not.toBeEmpty()
    await expect(log).not.toContainText('line 60')
    appendFileSync(file, Array.from({ length: 60 }, (_, i) => `line ${i + 1}\n`).join(''))
    await expect(log).toContainText('line 60', { timeout: 10_000 })
    const atEnd = () => log.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollHeight - el.scrollTop - el.clientHeight < 8)
    await expect.poll(atEnd, { message: 'the newest line is in view' }).toBe(true)
    await shot(page, 'bot-log', info.project.name)
    await log.evaluate((el) => { el.scrollTop = 0 })
    appendFileSync(file, 'line 61\n')
    await expect(log).toContainText('line 61', { timeout: 10_000 })
    expect(await log.evaluate((el) => el.scrollTop), 'someone reading further up is left there').toBe(0)
    await item.getByTestId('bgwork-log').click()
    await expect(log).toHaveCount(0)
    await page.keyboard.press('Escape')
    await row.getByRole('button', { name: 'Stop all background work' }).click()
    await expect(row).toHaveCount(0, { timeout: 20_000 })
  } finally { writeFileSync(env.fakeScript, before) }
})
