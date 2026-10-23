import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { PRODUCT_PROMPT } from '../../prompt.js'
import { beginRun, cursorArgs, cursorModel, ingest, reportOf, type Job, type Sink } from './run.js'

test('cursor-agent argv is non-interactive, and a follow-up resumes instead of pasting', () => {
  assert.deepEqual(cursorArgs({ prompt: 'fix it', model: 'grok-4.7-high' }).slice(0, 8), ['-p', '--force', '--output-format', 'stream-json', '--model', 'grok-4.7-high', '--', 'fix it'])
  assert.ok(cursorArgs({ prompt: 'more', model: 'm', resume: 'ses_1' }).includes('--resume'))
  assert.equal(cursorArgs({ prompt: 'more', model: 'm', resume: 'ses_1' }).at(-3), 'ses_1')
  assert.equal(cursorModel(undefined, undefined), 'grok-4.7-high')
  assert.equal(cursorModel('anthropic:claude-sonnet-5-5', 'xai:grok-4.7-high'), 'grok-4.7-high')
  assert.equal(cursorModel('xai:grok-4', 'anthropic:claude-sonnet-5-5'), 'grok-4')
})

test('a stream line is output, not a status the run did not print', () => {
  const p = ingest(ingest({ files: [], lines: [] }, 'waiting for chat interface to finish loading'), JSON.stringify({ type: 'result', subtype: 'success', session_id: 'ses_1', result: 'edited src/a.ts' }))
  assert.equal(p.sessionId, 'ses_1')
  assert.match(reportOf(p, 0, ['src/a.ts']), /src\/a\.ts/)
  assert.match(reportOf(p, 0, ['src/a.ts']), /edited src\/a\.ts/)
  assert.match(reportOf(p, 0, ['src/a.ts']), /waiting for chat interface/)
  assert.doesNotMatch(reportOf({ files: [], lines: [] }, 0, []), /loading|finished the chat/)
  assert.match(PRODUCT_PROMPT, /cursor_run/)
  assert.match(PRODUCT_PROMPT, /Never say a run is loading/)
  assert.doesNotMatch(PRODUCT_PROMPT, /answer their prompts by sending keys/)
})

test('a follow-up to a running job is a new --resume process, and stdin is never written', async () => {
  const ctx = {} as Ctx
  const calls: { args: string[]; cwd: string }[] = []
  const procs: { stdout: PassThrough; close: (code: number) => void; stdinReads: number }[] = []
  const h = {
    spawn(_cmd: string, args: string[], cwd: string) {
      calls.push({ args, cwd })
      const ee = new EventEmitter()
      const stdout = new PassThrough()
      const stderr = new PassThrough()
      let stdinReads = 0
      const proc = Object.assign(ee, { stdout, stderr, kill: () => true })
      Object.defineProperty(proc, 'stdin', { get() { stdinReads++; throw new Error('stdin') } })
      procs.push({ stdout, close: (code) => ee.emit('close', code), get stdinReads() { return stdinReads } })
      return proc
    },
    worktree: async () => '/wt',
    gitFiles: async () => ['src/a.ts'],
    cwdFor: (id: string) => (id === 'ses_1' ? '/wt' : undefined),
    remember: () => {},
  }
  const job = (taskId: string, prompt: string): Job => ({ agentId: 'a', repo: '/repo', prompt, model: 'grok-4.7-high', title: 'Fix', taskId })
  const done: string[] = []
  const sink = (tag: string): Sink => ({ signal: new AbortController().signal, progress: () => {}, finish: (_ok, summary) => { done.push(`${tag}:${summary}`) } })
  assert.equal(await beginRun(ctx, job('t1', 'fix it'), sink('t1'), h), 'started')
  assert.equal(calls.length, 1)
  assert.ok(calls[0]!.args.includes('-p') && calls[0]!.args.includes('--force') && !calls[0]!.args.includes('--resume'))
  procs[0]!.stdout.write(`${JSON.stringify({ type: 'system', session_id: 'ses_1' })}\n`)
  procs[0]!.stdout.write(`${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'typecheck passed' }] } })}\n`)
  assert.equal(await beginRun(ctx, job('t2', 'also this'), sink('t2'), h), 'queued')
  assert.equal(calls.length, 1)
  procs[0]!.close(0)
  await new Promise((r) => setImmediate(r))
  assert.equal(calls.length, 2)
  assert.ok(calls[1]!.args.includes('--resume') && calls[1]!.args.includes('ses_1'))
  assert.equal(calls[1]!.cwd, '/wt')
  assert.match(done[0] ?? '', /src\/a\.ts/)
  assert.match(done[0] ?? '', /typecheck passed/)
  assert.equal(procs[0]!.stdinReads, 0)
})
