import { execFileSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { spawnServer } from '../serverProc'

// Real server and routes, fake engine (BOATHOUSE_FAKE_PROVIDER, which echoes each message it is sent as "Fake session got: ..."). No window: the goal path is the server's.
// A /goal reaches the engine exactly once, as its own command: through a double send, an interrupt, a server restart and a resume. The transcript shows it once, as one note.
const serverDir = join(dirname(fileURLToPath(import.meta.url)), '../../../server')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)) }); s.on('error', rej) })

let root = '', port = 0, token = '', server: ChildProcess | undefined
const url = () => `http://127.0.0.1:${port}`
const api = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(url() + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const start = async () => {
  server = spawnServer(serverDir, { PORT: String(port), BOATHOUSE_E2E_CLEANUP: root, BOATHOUSE_DATA_ROOT: join(root, 'data'), BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_CODE_MEM_LEVEL: '100', ANTHROPIC_API_KEY: 'sk-ant-fake' })
  for (let i = 0; ; i++) {
    if (i > 120) throw new Error('server did not start')
    try { if ((await fetch(`${url()}/health`)).ok) break } catch { /* not yet */ }
    await sleep(250)
  }
  token = JSON.parse(readFileSync(join(root, 'data', 'server.json'), 'utf8')).token as string
}
const kill = async () => {
  const s = server
  if (!s || s.exitCode !== null || s.signalCode) return
  const gone = new Promise<void>((r) => s.once('exit', () => r()))
  s.kill('SIGKILL') // a crash, not a clean stop: held and in-flight state must survive on its own
  await gone
}
const notes = async (id: string): Promise<string[]> => ((await api('GET', `/api/claude-code/sessions/${id}/events?limit=1000`)) as { kind: string; text?: string }[]).flatMap((e) => (e.kind === 'note' && e.text ? [e.text] : []))
const texts = async (id: string): Promise<string[]> => ((await api('GET', `/api/claude-code/sessions/${id}/events?limit=1000`)) as { kind: string; text?: string }[]).flatMap((e) => (e.kind === 'text' && e.text ? [e.text] : []))
const count = (xs: string[], re: RegExp) => xs.filter((t) => re.test(t)).length

test.beforeAll(async ({}, info) => {
  test.skip(info.project.name !== 'large-dark', 'one run is enough: this spec owns its server')
  root = mkdtempSync(join(tmpdir(), 'boathouse-goal-'))
  mkdirSync(join(root, 'data'), { recursive: true })
  port = await freePort()
  await start()
})
test.afterAll(async () => { await kill(); if (root) rmSync(root, { recursive: true, force: true }) })

test('a /goal reaches the engine exactly once across a double send, an interrupt, a server restart and a resume', async () => {
  test.setTimeout(150_000)
  const repo = join(root, 'repo')
  mkdirSync(repo)
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: repo })
  await api('POST', '/api/onboarding/complete')
  const made = await api('POST', '/api/claude-code/sessions', { path: repo, engine: 'claude-code', prompt: 'hello there', workspace: 'current' })
  const id = made.id as string
  const get = () => api('GET', `/api/claude-code/sessions/${id}`)
  const goalSays = async () => count(await texts(id), /Fake session got: \/goal all tests pass/)
  // The fake engine never ends its first turn by itself, so the goal is set mid-turn: the owner's Enter queues it behind the turn, as in the app.
  await expect.poll(async () => (await get()).state, { timeout: 30_000 }).toBe('running')

  // The same goal sent twice at once (a double Enter, a retried request): one change, held behind the turn.
  const key = crypto.randomUUID()
  await Promise.all([api('PUT', `/api/claude-code/sessions/${id}/goal`, { text: 'all tests pass', key }), api('PUT', `/api/claude-code/sessions/${id}/goal`, { text: 'all tests pass', key })])
  expect((await get()).goal?.text).toBe('all tests pass')
  expect(await goalSays(), 'still waiting for the turn end').toBe(0)

  // The server dies with the goal still queued, comes back, and the session is resumed: the queued goal is kept as a goal.
  await kill()
  await start()
  await api('POST', `/api/claude-code/sessions/${id}/resume`, { prompt: 'back after the restart' }).catch(() => undefined) // boot may already have resumed it itself
  await expect.poll(async () => (await get()).live, { timeout: 30_000 }).toBe(true)
  await expect.poll(async () => (await get()).state, { timeout: 30_000 }).toBe('running')

  // An interrupt ends the turn: the queued goal goes out once, as its own /goal.
  await api('POST', `/api/claude-code/sessions/${id}/interrupt`, {})
  await expect.poll(goalSays, { timeout: 30_000 }).toBe(1)

  // More interrupts, a steer and a second resume cycle never bring it back.
  await api('POST', `/api/claude-code/sessions/${id}/send`, { text: 'carry on', steer: true })
  await expect.poll(async () => count(await texts(id), /Fake session got: carry on/), { timeout: 20_000 }).toBe(1)
  await api('POST', `/api/claude-code/sessions/${id}/interrupt`, {}).catch(() => undefined)
  await kill()
  await start()
  await api('POST', `/api/claude-code/sessions/${id}/resume`, { prompt: 'and again' }).catch(() => undefined) // boot may already have resumed it itself
  await expect.poll(async () => (await get()).live, { timeout: 30_000 }).toBe(true)
  await api('POST', `/api/claude-code/sessions/${id}/send`, { text: 'one more thing', steer: true })
  await expect.poll(async () => count(await texts(id), /Fake session got: one more thing/), { timeout: 20_000 }).toBe(1)

  const said = await texts(id)
  expect(await goalSays(), 'the engine got /goal once').toBe(1)
  expect(count(said, /Session goal, set by the owner/), 'never pinned as words').toBe(0)
  expect((await notes(id)).filter((t) => /all tests pass/.test(t)), 'one marker in the transcript, no message bubble').toEqual(['Goal set: all tests pass'])
})
