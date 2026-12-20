// Test helpers: a scripted fake `claude` binary (fakecli.mjs) plus a log the tests read back.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { TurnRequest } from '../../claude.js'
import { createCliClient, resetPlanLimit, type CliDeps } from './client.js'

export const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fakecli.mjs')
export type Ev = Record<string, any>

export function rig(script: Record<string, unknown>, o: Partial<CliDeps> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fakecli-test-'))
  const out = path.join(dir, 'log.jsonl')
  fs.writeFileSync(path.join(dir, 'script.json'), JSON.stringify(script))
  const prev = { s: process.env.FAKECLI_SCRIPT, o: process.env.FAKECLI_OUT }
  process.env.FAKECLI_SCRIPT = path.join(dir, 'script.json')
  process.env.FAKECLI_OUT = out
  const auth: boolean[] = []
  const state = { enabled: true, prewarm: false }
  const client = createCliClient({ enabled: () => state.enabled, prewarmOn: () => state.prewarm, bin: () => FAKE, onAuth: (ok) => auth.push(ok), ...o })
  const log = (): Ev[] => (fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  const of = (ev: string) => log().filter((e) => e.ev === ev)
  const cleanup = () => {
    client.stopAll()
    resetPlanLimit() // the plan-out time is module state; a limit test must not refuse the next test's reviews
    if (prev.s === undefined) delete process.env.FAKECLI_SCRIPT; else process.env.FAKECLI_SCRIPT = prev.s
    if (prev.o === undefined) delete process.env.FAKECLI_OUT; else process.env.FAKECLI_OUT = prev.o
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }) } catch { /* the fake may still be writing its log; the OS clears tmp */ }
  }
  return { client, state, auth, log, of, cleanup, dir }
}

export const handlers = () => {
  const seen: string[] = []
  return { seen, h: { start: (k: string) => void seen.push(`start:${k}`), delta: (k: string, t: string) => void seen.push(`${k}:${t}`), tool: (n: string) => void seen.push(`tool:${n}`), toolInput: (_i: string, n: string) => void seen.push(`input:${n}`) } }
}

export const req = (o: Partial<TurnRequest> = {}): TurnRequest => ({
  model: 'claude-cli:claude-sonnet-5-5', system: [{ type: 'text', text: 'You are a Bot.', cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'It is Tuesday.' }],
  messages: [{ role: 'user', content: 'hi' }], tools: [], effort: 'medium', agentId: 'a1', sessionId: 's1', source: 'user', ...o,
})

export const T = (text: string) => ({ blocks: [{ type: 'text', text }] })
export const U = (id: string, name: string, input: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ type: 'tool_use', id, name, input, ...extra })
