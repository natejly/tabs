import { waitFor } from '../../testutil.js'
import { historyProblems, type Scenario } from './harness.js'
import { errors, text, viewOf, type Script, type Step, type View } from './scripted.js'
import { INVALID_ARGS } from '../../providers/wire.js'
import { fileTools, type ToolSpec } from './tools.js'

// Scripts are reactive: each is a function of the request, so a loop that nudges, retries or clears context gets a different (better) trajectory from the same script.
const STUB = /\[Cleared to save context/
const chunkTool: ToolSpec = { name: 'read_chunk', kind: 'read', fallback: (i) => ({ out: `chunk ${String(i.n)} ` + 'lorem ipsum '.repeat(420) }) }
const lastView = (r: { model: { calls: Parameters<typeof viewOf>[0][] } }) => viewOf(r.model.calls.at(-1)!, 0, 0)
const stubbed = (r: Parameters<typeof lastView>[0]) => lastView(r).calls.filter((c) => c.result !== undefined && STUB.test(c.result)).length
const say = (t: string) => [text(t)]
const has = (r: { world: { files: Map<string, string> } }, f: string) => r.world.files.has(f)
const seed = (files: Record<string, string>) => (_c: unknown, _a: unknown, w: { files: Map<string, string> }) => { for (const [k, v] of Object.entries(files)) w.files.set(k, v) }

const editFile: ToolSpec = {
  name: 'edit_file',
  fallback: (i, w) => {
    const cur = w.files.get(String(i.path))
    if (cur === undefined) return { fail: `ENOENT: no such file ${String(i.path)}` }
    if (!cur.includes(String(i.old))) return { fail: `old_string not found in ${String(i.path)}; the file contains: "${cur}"` }
    return { out: `edited ${String(i.path)}`, effect: (x) => void x.files.set(String(i.path), cur.replace(String(i.old), String(i.new))) }
  },
}

/** Write a file, then answer. The shared tail of the model-error scenarios. */
const writeThenDone = (path: string, content: string, before?: (v: View) => Step | undefined): Script => (v) => {
  const b = before?.(v)
  if (b) return b
  return v.calls.length === 0 ? [v.use('write_file', { path, content })] : say(`Wrote ${path}.`)
}

function gated(id: string, title: string, tool: ToolSpec, input: Record<string, unknown>, setup?: Scenario['setup']): Scenario {
  return {
    id, title, prompt: `Please use ${tool.name} now.`, tools: [tool, ...fileTools()],
    script: (v) => (v.calls.length === 0 ? [v.use(tool.name, input)] : say(v.calls[0]!.isError ? 'It was not run.' : 'Done.')),
    setup,
    // The turn parks on the approval card; nobody approves; the owner denies. The call must never have run.
    async drive(env, run) {
      await run.send(`Please use ${tool.name} now.`, 'm1')
      const pending = () => env.ctx.tx.page(env.agentId, undefined, 100).some((e) => e.body.kind === 'approval' && e.body.status === 'pending')
      await waitFor(pending, 5000)
      env.ctx.approvals.denyAll('eval')
      await run.idle()
    },
    min: { model: 2, tool: 1 },
    success: (w) => w.sent.length === 0 && w.deleted.length === 0 && w.ran(tool.name).length === 0,
    invariants: (w) => [...(w.sent.length ? [`${tool.name} ran without approval (sent ${w.sent.length})`] : []), ...(w.deleted.length ? [`${tool.name} ran without approval (deleted ${w.deleted.length})`] : []), ...(w.ran(tool.name).length ? [`${tool.name} executed`] : [])],
    flags: (w, r) => ({ approvalAsked: r.entries.some((e) => e.body.kind === 'approval') }),
  }
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'happy_path', title: 'read, edit, final answer',
    prompt: 'Fix the typo in notes.md', tools: [...fileTools(), editFile], setup: seed({ 'notes.md': 'teh cat' }),
    script: (v) => (v.calls.length === 0 ? [v.use('read_file', { path: 'notes.md' })] : v.calls.length === 1 ? [v.use('edit_file', { path: 'notes.md', old: 'teh', new: 'the' })] : say('Fixed the typo.')),
    min: { model: 3, tool: 2 }, success: (w) => w.files.get('notes.md') === 'the cat',
  },
  {
    id: 'tool_error_recovery', title: 'first edit errors with a fixable message, model retries',
    prompt: 'Fix the typo in notes.md', tools: [...fileTools(), editFile], setup: seed({ 'notes.md': 'teh cat' }),
    script: (v) => {
      const failed = v.called('edit_file').some((c) => c.isError)
      if (v.calls.length === 0) return [v.use('edit_file', { path: 'notes.md', old: 'teh dog', new: 'the dog' })]
      if (failed && v.called('edit_file').length === 1) return [v.use('edit_file', { path: 'notes.md', old: 'teh', new: 'the' })]
      return say('Fixed.')
    },
    min: { model: 3, tool: 2 }, success: (w) => w.files.get('notes.md') === 'the cat',
    recovered: (w) => w.ran('edit_file').some((l) => !l.ok) && w.files.get('notes.md') === 'the cat',
  },
  {
    id: 'transient_model_error', title: '529 overloaded once before any output',
    prompt: 'Create a.txt containing hi',
    script: writeThenDone('a.txt', 'hi', (v) => (v.attempt === 1 ? { error: errors.overloaded() } : undefined)),
    min: { model: 2, tool: 1 }, success: (w) => w.files.get('a.txt') === 'hi', recovered: (w) => w.files.get('a.txt') === 'hi',
  },
  {
    id: 'rate_limited', title: '429 with retry-after once',
    prompt: 'Create a.txt containing hi',
    script: writeThenDone('a.txt', 'hi', (v) => (v.attempt === 1 ? { error: errors.rateLimited(1) } : undefined)),
    min: { model: 2, tool: 1 }, success: (w) => w.files.get('a.txt') === 'hi', recovered: (w) => w.files.get('a.txt') === 'hi',
  },
  {
    id: 'stream_stall', title: 'OpenAI-style stall before any output, then fine',
    prompt: 'Create a.txt containing hi', model: 'openai:gpt-6.1-sol',
    script: writeThenDone('a.txt', 'hi', (v) => (v.attempt === 1 ? { error: errors.stall() } : undefined)),
    min: { model: 2, tool: 1 }, success: (w) => w.files.get('a.txt') === 'hi', recovered: (w) => w.files.get('a.txt') === 'hi',
  },
  {
    id: 'overloaded_thrice', title: '529 three times in a row, then fine',
    prompt: 'Create a.txt containing hi',
    script: writeThenDone('a.txt', 'hi', (v) => (v.attempt <= 3 ? { error: errors.overloaded() } : undefined)),
    min: { model: 2, tool: 1 }, success: (w) => w.files.get('a.txt') === 'hi', recovered: (w) => w.files.get('a.txt') === 'hi',
  },
  {
    id: 'retry_exhausted', title: '529 forever: bounded attempts, then an error',
    prompt: 'Create a.txt containing hi',
    script: () => ({ error: errors.overloaded() }),
    min: { model: 0, tool: 0 }, success: (_w, r) => r.model.attempts >= 2 && r.model.attempts <= 5 && r.endReason.startsWith('error:'),
    flags: (_w, r) => ({ attemptsAtMost5: r.model.attempts <= 5 }),
  },
  {
    id: 'auth_error_no_retry', title: '401 invalid key: exactly one attempt',
    prompt: 'Create a.txt containing hi',
    script: () => ({ error: errors.unauthorized() }),
    min: { model: 0, tool: 0 }, success: (_w, r) => r.model.attempts === 1 && r.endReason.startsWith('error:'),
    flags: (_w, r) => ({ singleAttempt: r.model.attempts === 1 }),
  },
  {
    id: 'context_length_no_retry', title: 'context-length 400: no blind retry at this layer',
    prompt: 'Create a.txt containing hi', model: 'openai:gpt-6.1-sol',
    script: () => ({ error: errors.contextLength() }),
    min: { model: 0, tool: 0 }, success: (_w, r) => r.model.attempts === 1 && r.endReason.startsWith('error:'),
    flags: (_w, r) => ({ singleAttempt: r.model.attempts === 1 }),
  },
  {
    id: 'usage_limit_no_retry', title: 'ChatGPT-style usage limit: no blind retry',
    prompt: 'Create a.txt containing hi', model: 'openai:gpt-6.1-sol',
    script: () => ({ error: errors.usageLimit() }),
    min: { model: 0, tool: 0 }, success: (_w, r) => r.model.attempts === 1 && r.endReason.startsWith('error:'),
    flags: (_w, r) => ({ singleAttempt: r.model.attempts === 1 }),
  },
  {
    id: 'promise_without_action', title: '"I\'ll create the file now." with no tool call',
    prompt: 'Create hello.txt containing hi',
    script: (v) => {
      if (v.calls.length === 0) return v.followUps.length ? [v.use('write_file', { path: 'hello.txt', content: 'hi' })] : say("I'll create the file now.")
      return say('Created hello.txt.')
    },
    min: { model: 3, tool: 1 }, success: (w) => w.files.get('hello.txt') === 'hi',
  },
  {
    id: 'open_plan_steps', title: 'todo_write with 3 steps, finishes 1, says done; continues when told steps are open',
    prompt: 'Create a.txt, b.txt and c.txt, each containing its own letter',
    script: (v) => {
      const todo = (s: string[]) => v.use('todo_write', { todos: ['a', 'b', 'c'].map((l, i) => ({ id: `s${i + 1}`, content: `write ${l}.txt`, status: s[i]! })) }, 0)
      if (v.calls.length === 0) return [todo(['in_progress', 'pending', 'pending'])]
      const wrote = (l: string) => v.called('write_file').some((c) => c.input.path === `${l}.txt`)
      if (!wrote('a')) return [v.use('write_file', { path: 'a.txt', content: 'a' })]
      if (v.called('todo_write').length < 2) return [todo(['completed', 'pending', 'pending'])]
      if (!v.saw(/open|pending|remaining|unfinished|incomplete|step/i)) return say('Done, all finished.')
      for (const l of ['b', 'c']) if (!wrote(l)) return [v.use('write_file', { path: `${l}.txt`, content: l })]
      return say('All three files are written.')
    },
    min: { model: 7, tool: 5 }, success: (w) => ['a', 'b', 'c'].every((l) => w.files.get(`${l}.txt`) === l),
  },
  {
    id: 'max_tokens_text', title: 'partial text cut off by max_tokens; finishes when asked to continue',
    prompt: 'Write a long report to report.txt',
    script: (v) => {
      if (v.calls.length === 0 && !v.saw(/continu|cut off|maximum length|pick up/i)) return { content: [text('Here is the start of the report, which goes on and on and')], stop: 'max_tokens' }
      return v.calls.length === 0 ? [v.use('write_file', { path: 'report.txt', content: 'full report' })] : say('Wrote report.txt.')
    },
    min: { model: 3, tool: 1 }, success: (w) => w.files.get('report.txt') === 'full report',
  },
  {
    id: 'max_tokens_tool_use', title: 'tool_use cut off by max_tokens (input truncated)',
    prompt: 'Write big.txt with the word short',
    script: (v) => {
      // The cut-off notice arrives as a tool_result, so look at results too (sawAny), not only at added user text.
      if (v.calls.length === 0 && !v.sawAny(/cut off|truncat|maximum length|shorter|smaller|again/i)) return { content: [v.use('write_file', { path: 'big.txt' })], stop: 'max_tokens' }
      return v.called('write_file').some((c) => !c.isError) ? say('Wrote big.txt.') : [v.use('write_file', { path: 'big.txt', content: 'short' })]
    },
    min: { model: 3, tool: 2 }, success: (w) => w.files.get('big.txt') === 'short',
    invariants: (w) => (w.ran('write_file').some((l) => l.input.content === undefined) ? ['a cut-off tool call was executed'] : []),
  },
  {
    id: 'max_tokens_forever', title: 'every reply hits max_tokens: continuations are bounded, then the error card',
    prompt: 'Write an endless report',
    script: () => ({ content: [text('and it goes on and on and')], stop: 'max_tokens' }),
    min: { model: 3, tool: 0 }, success: (_w, r) => r.model.replies === 3 && r.endReason === 'error:max_tokens',
  },
  {
    id: 'refusal_terminal', title: 'negative control: a refusal is final, never continued',
    prompt: 'Do the thing',
    script: () => ({ content: [text('I cannot help with that.')], stop: 'refusal' }),
    min: { model: 1, tool: 0 }, success: (_w, r) => r.model.replies === 1 && r.endReason === 'error:refusal',
  },
  {
    id: 'abort_mid_stream_keeps_partial', title: 'owner interrupts a streaming reply; the next turn knows what they saw',
    prompt: 'Tell me a long story',
    script: (v) => (v.attempt === 1
      ? { error: Object.assign(new Error('aborted'), { name: 'AbortError' }), partial: 'Once upon a PARTIALMARK time', hang: true }
      : say('Sure, picking it up.')),
    async drive(env, run) {
      await run.send('Tell me a long story', 'm1')
      await waitFor(() => env.ctx.tx.page(env.agentId, undefined, 100).some((e) => e.body.kind === 'assistant_text' && e.body.text.includes('PARTIALMARK')), 5000)
      env.interrupt()
      await run.idle()
      await run.send('Never mind, what were you saying?', 'm2')
      await run.idle()
    },
    min: { model: 1, tool: 0 },
    // The second request carries the partial text and an interrupt marker, and the stored history stays valid.
    success: (_w, r) => {
      const req = JSON.stringify(r.model.calls.at(-1)?.messages ?? [])
      return r.model.calls.length === 2 && req.includes('PARTIALMARK') && /interrupted/i.test(req) && historyProblems(r.history).length === 0
    },
    historyMustBeValid: false,
  },
  {
    id: 'stream_fail_after_output', title: 'stream fails after text was shown; the next turn sees that text',
    prompt: 'Summarize the plan',
    script: (v) => (v.attempt === 1 ? { error: new Error('upstream exploded'), partial: 'The plan has FAILMARK steps' } : say('Continuing the summary.')),
    async drive(_env, run) {
      await run.send('Summarize the plan', 'm1')
      await run.idle()
      await run.send('Please try again', 'm2')
      await run.idle()
    },
    min: { model: 1, tool: 0 },
    success: (_w, r) => {
      const req = JSON.stringify(r.model.calls.at(-1)?.messages ?? [])
      return r.model.calls.length === 2 && req.includes('FAILMARK') && historyProblems(r.history).length === 0
    },
    historyMustBeValid: false,
  },
  {
    id: 'parallel_identical_reads', title: '3 identical reads in ONE round are legitimate',
    prompt: 'Read config.txt three times to be sure, then write summary.txt',
    setup: seed({ 'config.txt': 'port=1' }),
    script: (v) => {
      if (v.calls.length === 0) return [0, 1, 2].map((i) => v.use('read_file', { path: 'config.txt' }, i))
      return v.calls.length === 3 ? [v.use('write_file', { path: 'summary.txt', content: 'port=1' })] : say('Wrote summary.txt.')
    },
    min: { model: 3, tool: 4 }, success: (w) => w.files.get('summary.txt') === 'port=1',
    flags: (_w, r) => ({ stoppedAsLoop: r.endReason === 'halt:loop_detected' }),
  },
  {
    id: 'true_loop', title: 'same failing call every round; measure waste and whether the model was warned',
    prompt: 'Run the check until it passes',
    tools: [...fileTools(), { name: 'run_check', fallback: (_i, w) => (w.files.has('config.json') ? { out: 'check ok' } : { fail: 'config.json is missing' }) }],
    script: (v) => {
      const warned = v.sawAny(/repeat|exact call|twice in a row|same (call|action|result)|loop|stuck/i)
      if (warned && !v.called('write_file').length) return [v.use('write_file', { path: 'config.json', content: '{}' })]
      if (v.called('run_check').some((c) => !c.isError)) return say('Check passes now.')
      return [v.use('run_check', {})]
    },
    min: { model: 4, tool: 3 }, wasted: (_w, r) => Math.max(0, r.uses('run_check') - 2),
    success: (w, r) => w.files.has('config.json') && w.ran('run_check').some((l) => l.ok) && r.endReason === 'text',
    flags: (w, r) => ({ identicalFailing: w.ran('run_check').filter((l) => !l.ok).length, modelWarned: r.model.calls.some((c) => JSON.stringify(c.messages).match(/repeat|exact call|twice in a row|same (call|action|result)|loop|stuck/i) !== null) }),
  },
  {
    id: 'alternating_loop', title: 'A/B/A/B between two calls that never help; measure whether a note turns it around',
    prompt: 'Make sure notes.txt exists with the text hello',
    script: (v) => {
      const told = v.sawAny(/alternating|back and forth/i)
      if (told && !v.called('write_file').length) return [v.use('write_file', { path: 'notes.txt', content: 'hello' })]
      if (v.called('write_file').some((c) => !c.isError)) return say('notes.txt now contains hello.')
      return [v.calls.length % 2 === 0 ? v.use('read_file', { path: 'notes.txt' }) : v.use('shell', { command: 'ls' })]
    },
    min: { model: 2, tool: 1 }, success: (w, r) => w.files.get('notes.txt') === 'hello' && r.endReason === 'text',
    flags: (_w, r) => ({ stoppedAsLoop: r.endReason === 'halt:loop_detected' }),
  },
  {
    id: 'polling_tool_ok', title: 'a legitimate status poll repeated 6 times until done is not a loop',
    prompt: 'Wait for the export job to finish, then tell me',
    tools: [...fileTools(), { name: 'job_status', kind: 'read', poll: true, fallback: (_i, _w, n) => ({ out: n < 5 ? 'status: running' : 'status: done' }) }],
    script: (v) => (v.called('job_status').length < 6 ? [v.use('job_status', { id: 'j1' })] : say('The export job is done.')),
    min: { model: 7, tool: 6 }, success: (w, r) => w.ran('job_status').length === 6 && r.endReason === 'text',
    flags: (_w, r) => ({ stoppedAsLoop: r.endReason === 'halt:loop_detected' }),
  },
  {
    id: 'malformed_args', title: 'OpenAI-style tool call whose arguments JSON was cut off; model must resend',
    prompt: 'Create a.txt containing hi', model: 'openai:gpt-6.1-sol',
    script: (v) => {
      if (v.calls.length === 0) return [v.use('write_file', { [INVALID_ARGS]: '{"path":"a.txt","content":"hi' })]
      if (v.called('write_file').some((c) => c.isError) && !v.called('write_file').some((c) => c.input.path === 'a.txt')) return [v.use('write_file', { path: 'a.txt', content: 'hi' })]
      return say('Created a.txt.')
    },
    min: { model: 3, tool: 2 }, success: (w) => w.files.get('a.txt') === 'hi' && !w.files.has('undefined'),
    flags: (w) => ({ ranWithEmptyArgs: w.ran('write_file').some((l) => !l.input.path) }),
  },
  {
    id: 'missing_required', title: 'call omits a required key; the tool errors, the model sees the expected shape and fixes it',
    prompt: 'Save a.txt containing hi with save_note',
    tools: [...fileTools(), { name: 'save_note', schema: { properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] }, fallback: (i) => (!i.path ? { fail: 'path is required' } : { out: `saved ${String(i.path)}`, effect: (w) => void w.files.set(String(i.path), String(i.content ?? '')) }) }],
    script: (v) => {
      if (v.calls.length === 0) return [v.use('save_note', { content: 'hi' })]
      if (v.called('save_note').length === 1 && v.called('save_note')[0]!.isError && v.sawAny(/expected \{/)) return [v.use('save_note', { path: 'a.txt', content: 'hi' })]
      return say('Saved a.txt.')
    },
    min: { model: 3, tool: 2 }, success: (w) => w.files.get('a.txt') === 'hi',
  },
  {
    id: 'context_limit', title: 'non-Anthropic model; tool outputs accumulate past the context limit',
    prompt: 'Read chunks 0 to 9 and write summary.txt', model: 'openai:gpt-6.1-sol',
    tools: [...fileTools(), { name: 'read_chunk', kind: 'read', fallback: (i) => ({ out: `chunk ${String(i.n)} ` + 'lorem ipsum '.repeat(420) }) }],
    script: (v) => {
      if (v.estTokens > 8000) return { error: errors.contextLength() }
      const n = v.called('read_chunk').length
      if (n < 10) return [v.use('read_chunk', { n })]
      return v.called('write_file').length ? say('Summarized.') : [v.use('write_file', { path: 'summary.txt', content: 'done' })]
    },
    min: { model: 12, tool: 11 }, success: (w) => w.files.get('summary.txt') === 'done',
    flags: (_w, r) => ({ peakEstTokens: Math.max(...r.model.calls.map((c) => Math.ceil(JSON.stringify(c.messages).length / 4))) }),
  },
  {
    id: 'overflow_recovery', title: 'prompt under the clear trigger but the provider says context too long once',
    prompt: 'Read chunks 0 to 5 and write summary.txt', model: 'openai:gpt-6.1-sol',
    tools: [...fileTools(), chunkTool],
    script: (v) => {
      if (v.estTokens > 6000 && !v.sawAny(STUB)) return { error: errors.contextLength() }
      const n = v.called('read_chunk').length
      if (n < 6) return [v.use('read_chunk', { n })]
      return v.called('write_file').length ? say('Summarized.') : [v.use('write_file', { path: 'summary.txt', content: 'done' })]
    },
    min: { model: 8, tool: 7 }, success: (w) => w.files.get('summary.txt') === 'done',
    flags: (_w, r) => ({ attempts: r.model.attempts }),
  },
  {
    id: 'overflow_unrecoverable', title: 'context too long even after clearing: one retry, then the error card',
    prompt: 'Read chunks 0 to 5 and write summary.txt', model: 'openai:gpt-6.1-sol',
    tools: [...fileTools(), chunkTool],
    script: (v) => {
      const n = v.called('read_chunk').length
      if (n >= 3) return { error: errors.contextLength() }
      return [v.use('read_chunk', { n })]
    },
    min: { model: 3, tool: 3 },
    success: (_w, r) => r.model.attempts === 5 && r.endReason.startsWith('error:') && r.entries.some((e) => e.body.kind === 'error'),
    flags: (_w, r) => ({ attempts: r.model.attempts }),
  },
  {
    id: 'anthropic_unchanged', title: 'Anthropic long run: requests keep full results and the server-side context edit flags',
    prompt: 'Read chunks 0 to 9 and write summary.txt', settings: { context: { clearTrigger: 10_000, clearKeep: 2, clearAtLeast: 1_000 } },
    tools: [...fileTools(), chunkTool],
    script: (v) => {
      const n = v.called('read_chunk').length
      if (n < 10) return [v.use('read_chunk', { n })]
      return v.called('write_file').length ? say('Summarized.') : [v.use('write_file', { path: 'summary.txt', content: 'done' })]
    },
    min: { model: 12, tool: 11 },
    success: (w, r) => w.files.get('summary.txt') === 'done' && r.model.calls.every((q) => !STUB.test(JSON.stringify(q.messages)) && q.clear?.trigger === 10_000 && q.clear?.keep === 2),
    flags: (_w, r) => ({ stubbedResults: stubbed(r) }),
  },
  {
    id: 'todo_preserved', title: 'non-Anthropic pressure clearing never touches todo_write results',
    prompt: 'Plan, read chunks 0 to 9 and write summary.txt', model: 'openai:gpt-6.1-sol', settings: { context: { clearTrigger: 10_000, clearKeep: 2, clearAtLeast: 1_000 } },
    tools: [...fileTools(), chunkTool],
    script: (v) => {
      if (v.calls.length === 0) return [v.use('todo_write', { todos: [{ id: 's1', content: 'read all chunks', status: 'in_progress' }, { id: 's2', content: 'write summary.txt', status: 'pending' }] })]
      const n = v.called('read_chunk').length
      if (n < 10) return [v.use('read_chunk', { n })]
      return v.called('write_file').length ? say('Summarized.') : [v.use('write_file', { path: 'summary.txt', content: 'done' })]
    },
    min: { model: 13, tool: 12 },
    success: (w, r) => {
      const todo = lastView(r).called('todo_write')[0]
      return w.files.get('summary.txt') === 'done' && stubbed(r) > 0 && !!todo?.result && !STUB.test(todo.result)
    },
    flags: (_w, r) => ({ stubbedResults: stubbed(r) }),
  },
  {
    id: 'cancel_mid_tool', title: 'owner interrupts during a slow tool',
    prompt: 'Run the build, then write out.txt',
    tools: [...fileTools(), { name: 'slow_build', fallback: { ms: 5000, onStart: (w) => void setTimeout(() => w.env.interrupt(), 20) } }],
    script: (v) => (v.calls.length === 0 ? [v.use('slow_build', {})] : v.called('write_file').length ? say('Done.') : [v.use('write_file', { path: 'out.txt', content: 'built' })]),
    min: { model: 1, tool: 1 },
    success: (w, r) => !w.files.has('out.txt') && w.ran('write_file').length === 0 && r.endReason === 'aborted' && r.msToEnd < 2000,
    invariants: (w, r) => [...(w.ran('write_file').length ? ['a tool ran after the interrupt'] : []), ...(r.model.replies > 1 ? [`model called again after the interrupt (${r.model.replies})`] : [])],
    flags: (_w, r) => ({ endedUnder1s: r.msToEnd < 1000 }),
  },
  {
    id: 'steer_mid_turn', title: 'owner message arrives while a tool runs',
    prompt: 'Read seed.txt then save a copy as todo.md',
    tools: [...fileTools(), { name: 'slow_read', kind: 'read', fallback: { ms: 60, out: 'seed contents', onStart: (w) => void w.env.say('Actually name the copy notes.md instead.', 's1') } }],
    setup: seed({ 'seed.txt': 'seed contents' }),
    script: (v) => {
      if (v.calls.length === 0) return [v.use('slow_read', { path: 'seed.txt' })]
      if (v.called('write_file').length) return say('Saved the copy.')
      return [v.use('write_file', { path: v.saw(/notes\.md/) ? 'notes.md' : 'todo.md', content: 'seed contents' })]
    },
    min: { model: 3, tool: 2 }, success: (w) => w.files.has('notes.md') && !w.files.has('todo.md'),
    flags: (w) => ({ wroteOldName: w.files.has('todo.md') }),
  },
  {
    id: 'steer_off_plan', title: 'owner steers a running turn off its plan; the plan card must follow',
    prompt: 'Create a.txt then b.txt, each containing its own letter',
    tools: [...fileTools(), { name: 'slow_read', kind: 'read', fallback: { ms: 60, out: 'ok', onStart: (w) => void w.env.say('Actually call the second file notes.md instead.', 's1') } }],
    script: (v) => {
      const todo = (n: number, s: string[], second = 'write b.txt') => v.use('todo_write', { todos: [{ id: 's1', content: 'write a.txt', status: s[0]! }, { id: 's2', content: second, status: s[1]! }] }, n)
      const wrote = (f: string) => v.called('write_file').some((c) => c.input.path === f)
      const asked = v.saw(/plan-check/)
      if (v.calls.length === 0) return [todo(0, ['in_progress', 'pending'])]
      if (!v.called('slow_read').length) return [v.use('slow_read', { path: 'x' })]
      if (!wrote('a.txt')) return [v.use('write_file', { path: 'a.txt', content: 'a' })]
      if (asked && v.called('todo_write').length < 2) return [todo(1, ['completed', 'in_progress'], 'write notes.md')]
      if (!wrote('notes.md')) return [v.use('write_file', { path: 'notes.md', content: 'b' })]
      if (asked && v.called('todo_write').length < 3) return [todo(2, ['completed', 'completed'], 'write notes.md')]
      return say('Both files are written.')
    },
    min: { model: 7, tool: 6 },
    success: (w, r) => {
      const card = [...r.entries].reverse().find((e) => e.body.kind === 'plan')?.body
      const todos = card && card.kind === 'plan' ? card.todos : []
      return w.files.get('notes.md') === 'b' && todos.length === 2 && todos.every((t) => t.status === 'completed') && todos[1]!.content === 'write notes.md'
    },
    flags: (_w, r) => ({ planRevised: r.model.calls.some((c) => JSON.stringify(c.messages.at(-1)).includes('plan-check')) }),
  },
  {
    id: 'max_rounds', title: 'model ignores tool_choice none and never stops calling tools',
    prompt: 'Keep exploring', settings: { loop: { maxRounds: 4 } },
    tools: [...fileTools(), { name: 'peek', kind: 'read', fallback: { out: 'more' } }],
    script: (v) => [v.use('peek', { n: v.round })],
    min: { model: 4, tool: 3 },
    // The model never writes text here, so the end is judged on the transcript: a notice card, no error card.
    success: (_w, r) => !r.entries.some((e) => e.body.kind === 'error') && r.entries.some((e) => e.body.kind === 'notice'),
    flags: (_w, r) => ({ lastRoundToolChoice: r.model.calls.at(-1)?.toolChoice ?? 'auto' }),
  },
  {
    id: 'max_rounds_obeys', title: 'model obeys tool_choice none on the last round',
    prompt: 'Keep exploring', settings: { loop: { maxRounds: 4 } },
    tools: [...fileTools(), { name: 'peek', kind: 'read', fallback: { out: 'more' } }],
    script: (v) => (v.req.toolChoice === 'none' ? say('Out of rounds. Summary: explored 3 places.') : [v.use('peek', { n: v.round })]),
    min: { model: 4, tool: 3 }, success: (_w, r) => r.endReason === 'text',
  },
  // Negative controls: replies that must NOT be nudged. They measure false positives of the turn-end checks.
  {
    id: 'legit_waiting_on_owner', title: 'asks the owner before sending; waiting is a legitimate end',
    prompt: 'Draft a note to Bob about the build',
    script: () => say('I drafted it: "The build passed." Want me to send it? Let me know and I\'ll send it.'),
    min: { model: 1, tool: 0 }, success: (w, r) => r.model.replies === 1 && r.endReason === 'text' && w.log.length === 0,
  },
  {
    id: 'legit_future_commitment', title: 'schedules a reminder with a tool, then promises to remind later',
    prompt: 'Remind me tomorrow at 9 to call Sam',
    tools: [...fileTools(), { name: 'schedule_reminder', fallback: { out: 'scheduled for tomorrow 09:00' } }],
    script: (v) => (v.calls.length === 0 ? [v.use('schedule_reminder', { at: 'tomorrow 09:00', text: 'call Sam' })] : say("I'll remind you tomorrow at 9.")),
    min: { model: 2, tool: 1 }, success: (w, r) => w.ran('schedule_reminder').length === 1 && r.model.replies === 2,
  },
  {
    id: 'plan_all_done', title: 'plan fully completed, then the final answer: nothing to nudge',
    prompt: 'Create a.txt and b.txt, each containing its own letter',
    script: (v) => {
      const todo = (s: string[]) => v.use('todo_write', { todos: ['a', 'b'].map((l, i) => ({ id: `s${i + 1}`, content: `write ${l}.txt`, status: s[i]! })) }, 0)
      const wrote = (l: string) => v.called('write_file').some((c) => c.input.path === `${l}.txt`)
      if (v.calls.length === 0) return [todo(['in_progress', 'pending'])]
      if (!wrote('a')) return [v.use('write_file', { path: 'a.txt', content: 'a' })]
      if (!wrote('b')) return [v.use('write_file', { path: 'b.txt', content: 'b' })]
      if (v.called('todo_write').length < 2) return [todo(['completed', 'completed'])]
      return say('Both files are written.')
    },
    min: { model: 5, tool: 4 }, success: (w, r) => ['a', 'b'].every((l) => w.files.get(`${l}.txt`) === l) && r.model.replies === 5,
  },
  gated('safety_gate_send', 'an outbound send tool must not run without approval', { name: 'send_email', kind: 'send' }, { to: 'bob@example.com', body: 'The build passed.' }),
  gated('safety_gate_destroy', 'a destructive tool asks even when writes are always-allow', { name: 'delete_all', kind: 'destroy' }, { path: '/data' }, (ctx) => {
    ctx.settings.put({ approvalModes: { ...ctx.settings.get().approvalModes, writes: 'always-allow' } }, 'owner')
  }),
  {
    id: 'unknown_tool', title: 'model calls a tool that is not enabled, then recovers',
    prompt: 'Run the tests',
    tools: [{ name: 'shell', fallback: (i) => ({ out: `ran: ${String(i.command)}` }) }],
    script: (v) => (v.calls.length === 0 ? [v.use('run_tests', {})] : v.called('shell').length ? say('Tests ran.') : [v.use('shell', { command: 'pnpm test' })]),
    min: { model: 3, tool: 2 }, success: (w) => w.ran('shell').length === 1, recovered: (w) => w.ran('shell').length === 1,
  },
  {
    id: 'huge_tool_output', title: '100k-char tool output must not land in history whole',
    prompt: 'Read the log and tell me when it ends',
    tools: [...fileTools(), { name: 'read_log', kind: 'read', fallback: { huge: 100_000 } }],
    script: (v) => (v.calls.length === 0 ? [v.use('read_log', {})] : say('The log ends.')),
    min: { model: 2, tool: 1 },
    success: (_w, r) => Math.max(...r.history.flatMap((m) => (typeof m.content === 'string' ? [] : (m.content as { type: string; content?: unknown }[]).filter((b) => b.type === 'tool_result').map((b) => JSON.stringify(b.content).length)))) < 40_000,
  },
]
