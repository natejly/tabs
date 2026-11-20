import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { showChat } from '../stage'

// Real server, fake engine (BOATHOUSE_FAKE_PROVIDER): start a scratch session from the route, see its tab with no Push or Open PR, turn it into a project at a temp folder.
// The only stub is the native folder picker (the main process dialog answers a temp folder). Run with BOATHOUSE_NO_FOCUS=1.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/feat-code-scratch'
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: r.status, j: (await r.json().catch(() => ({}))) as any }
}
/** Scratch folders go to a temp root, never the owner's ~/boathouse-scratch (the setting is owner-only and refused inside the data root). */
const useTempRoot = async (env: { url: string; token: string }): Promise<string> => {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'cc-scratch-root-'))), 'scratch')
  const cfg = (await call(env, 'GET', '/api/claude-code/config')).j
  const r = await call(env, 'PUT', '/api/claude-code/config', { ...cfg, scratchRoot: root })
  expect(r.status, JSON.stringify(r.j)).toBe(200)
  return root
}
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()

test.beforeEach(({}, info) => { test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only') })

test('scratch refusals on the real server: a non-empty or secret destination is refused, delete needs a confirm', async ({ env }) => {
  await useTempRoot(env)
  const started = await call(env, 'POST', '/api/claude-code/scratch', { prompt: 'Throwaway sketch' })
  expect(started.status).toBe(200)
  const id = started.j.id as string
  await call(env, 'POST', `/api/claude-code/sessions/${id}/stop`)
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${id}`)).j.live, { timeout: 30_000 }).toBe(false)
  const full = realpathSync(mkdtempSync(join(tmpdir(), 'cc-scratch-full-')))
  execFileSync('git', ['init', '-q'], { cwd: full })
  const bad = await call(env, 'POST', `/api/claude-code/sessions/${id}/scratch/project`, { path: full })
  expect(bad.status).toBe(409)
  expect(bad.j.error).toMatch(/not empty/)
  const secret = await call(env, 'POST', `/api/claude-code/sessions/${id}/scratch/project`, { path: join(env.root, 'data', 'proj') })
  expect(secret.status).toBe(400)
  const inData = await call(env, 'PUT', '/api/claude-code/config', { ...(await call(env, 'GET', '/api/claude-code/config')).j, scratchRoot: join(env.root, 'data', 'scratch') })
  expect(inData.status).toBe(400) // the scratch root cannot be moved into the data root
  const ask = await call(env, 'POST', `/api/claude-code/sessions/${id}/scratch/delete`, {})
  expect([ask.status, ask.j.needsConfirm]).toEqual([409, true])
  expect((await call(env, 'GET', `/api/claude-code/sessions/${id}`)).status).toBe(200)
  expect((await call(env, 'POST', `/api/claude-code/sessions/${id}/scratch/delete`, { confirm: true })).status).toBe(200)
  expect((await call(env, 'GET', `/api/claude-code/sessions/${id}`)).status).toBe(404)
})
