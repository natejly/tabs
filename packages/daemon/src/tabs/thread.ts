// tabs thread: start, send to, show, list and configure coding sessions on this computer's server. Same routes the app uses (owner token).
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import type { CodeQuestionCard, CodeSentMessage, CodeSession, CodeStartRes } from '@boathouse/protocol'
import { CODE_ENGINES, CODE_MODES } from '@boathouse/protocol'
import { api, CliError, flags, ms, out, printJson, sleep, stdinText, type Conn, type Global } from './client.js'

export const THREAD_USAGE = `tabs thread <command>
  start <dir> [prompt|-]   start a coding session in a folder (add it as a project first if needed)
      --worktree | --no-worktree   a new git worktree, or work in the folder itself (default: the project's choice)
      --title <text>  --engine <${CODE_ENGINES.join('|')}>  --model <id>  --effort <level>  --mode <${CODE_MODES.join('|')}>
      --option key=value (repeatable: Claude Code's own options)  --bot <id>  --machine <id>  --wait
  send <id> <message|-> [--wait] [--steer] [--fresh]   message a session; if it asks a question, the message answers it
                 --fresh: same session and folder, but the agent starts a new conversation
  show <id>      what the session is doing and its last message (--json: also who sent each message)
  list           sessions (state "needs input" when one waits for you)
  configure <id> [--model <id>] [--effort <level>] [--fast | --no-fast]
  stop <id>      stop the current turn
  settle <id> | unsettle <id>   move a session to Settled, or back
Common: --json  --wait waits for the turn to end. Exit status: 0 ok, 1 failed or stopped, 2 waiting for your input.`

type Row = CodeSession & { peer?: unknown }
export const label = (s: Pick<CodeSession, 'state' | 'waiting'>): string => (s.state === 'waiting' || s.waiting ? 'needs input' : s.state)
const busy = (s: CodeSession): boolean => s.state === 'running' || s.state === 'queued'

/** A line per question: an option's label or id picks it, anything else is the typed answer. */
export function answerJson(qs: CodeQuestionCard['questions'], text: string): string {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const one = qs.length === 1
  if (!one && lines.length !== qs.length) throw new CliError(`The session asks ${qs.length} questions; give one line per question, in order:\n${qs.map((q, i) => `  ${i + 1}. ${q.question}${q.options.length ? ` [${q.options.map((o) => o.label).join(' | ')}]` : ''}`).join('\n')}`)
  const ans: Record<string, { options?: string[]; other?: string }> = {}
  qs.forEach((q, i) => {
    const line = one ? text.trim() : lines[i]!
    const picked = line.split(',').map((p) => p.trim()).map((p) => q.options.find((o) => o.id === p || o.label.toLowerCase() === p.toLowerCase())?.id)
    ans[q.id] = picked.length && picked.every(Boolean) && (q.multi || picked.length === 1) ? { options: picked as string[] } : { other: line }
  })
  return JSON.stringify(ans)
}

async function get(c: Conn, id: string): Promise<Row> { return api<Row>(c, 'GET', `/api/claude-code/sessions/${encodeURIComponent(id)}`) }

/** Polls until the turn ends. Returns the exit status: 0 idle, 1 failed or stopped, 2 waiting on the owner. */
export async function waitTurn(c: Conn, id: string, g: Global, o: { timeoutS?: number; pollMs?: number } = {}): Promise<number> {
  const end = o.timeoutS ? Date.now() + o.timeoutS * 1000 : Infinity
  await sleep(o.pollMs ?? 700) // the turn may not have started yet
  for (;;) {
    const s = await get(c, id)
    if (!busy(s)) {
      if (g.json) printJson(s); else { out(s.lastText?.trim() || '(no message)'); if (s.state === 'waiting') out(`\nWaiting for you: ${s.waiting?.title ?? 'a question'}. Answer with: tabs thread send ${id} "<answer>"`); if (s.error) out(`\n${s.error}`) }
      return s.state === 'waiting' ? 2 : s.state === 'failed' || s.state === 'stopped' ? 1 : 0
    }
    if (Date.now() > end) throw new CliError(`Still running after ${o.timeoutS} s. It keeps going; check it with: tabs thread show ${id}`, 4)
    await sleep(o.pollMs ?? 1000)
  }
}

const opts = { json: { type: 'boolean' }, wait: { type: 'boolean' }, timeout: { type: 'string' } } as const

export async function thread(argv: readonly string[], g: Global, c: () => Promise<Conn>): Promise<number> {
  const [sub, ...rest] = argv
  switch (sub) {
    case 'list': case 'ls': {
      const all = await api<Row[]>(await c(), 'GET', '/api/claude-code/sessions')
      if (g.json) { printJson(all); return 0 }
      if (!all.length) out('No sessions.')
      for (const s of all.filter((x) => !x.peer)) out(`${s.id}  ${label(s).padEnd(11)} ${(s.engine ?? 'claude-code').padEnd(11)} ${s.title}`)
      return 0
    }
    case 'show': {
      const id = rest[0]; if (!id) throw new CliError('Usage: tabs thread show <id>')
      const s = await get(await c(), id)
      if (g.json) { printJson({ ...s, messages: await api<CodeSentMessage[]>(await c(), 'GET', `/api/claude-code/sessions/${encodeURIComponent(id)}/messages`).catch(() => []) }); return 0 }
      out(`${s.title}\n  id ${s.id} · ${label(s)} · ${s.engine ?? 'claude-code'}${s.model ? ` · ${s.model}` : ''}\n  folder ${s.cwd}${s.branch ? ` · branch ${s.branch}` : ''}\n  ${s.turns} turn${s.turns === 1 ? '' : 's'} · ${s.files.length} file${s.files.length === 1 ? '' : 's'} changed · $${s.costUsd.toFixed(2)}${s.startedAt ? ` · ${ms((s.endedAt ?? Date.now()) - s.startedAt)}` : ''}`)
      if (s.waiting) out(`  waiting for you: ${s.waiting.title}`)
      if (s.error) out(`  error: ${s.error}`)
      if (s.lastText) out(`\n${s.lastText.trim()}`)
      return 0
    }
    case 'start': {
      const f = flags(rest, { options: { ...opts, worktree: { type: 'boolean' }, 'no-worktree': { type: 'boolean' }, title: { type: 'string' }, engine: { type: 'string' }, model: { type: 'string' }, effort: { type: 'string' }, mode: { type: 'string' }, option: { type: 'string', multiple: true }, bot: { type: 'string' }, machine: { type: 'string' } } })
      const [dir, ...p] = f.positionals
      if (!dir) throw new CliError('Usage: tabs thread start <dir> [prompt|-]')
      const engine = f.values.engine ?? 'claude-code'
      if (!(CODE_ENGINES as readonly string[]).includes(engine)) throw new CliError(`--engine is one of ${CODE_ENGINES.join(', ')}.`)
      if (f.values.mode && !(CODE_MODES as readonly string[]).includes(f.values.mode)) throw new CliError(`--mode is one of ${CODE_MODES.join(', ')}.`)
      let path: string
      try { path = realpathSync(resolve(dir)) } catch { throw new CliError(`${dir} is not a folder.`) }
      const prompt = p.join(' ') === '-' ? await stdinText() : p.join(' ')
      const cc = Object.fromEntries(((f.values.option ?? []) as string[]).map((kv) => { const i = kv.indexOf('='); if (i < 1) throw new CliError(`--option wants key=value, not "${kv}".`); const v = kv.slice(i + 1); return [kv.slice(0, i), v === 'true' ? true : v === 'false' ? false : v !== '' && !Number.isNaN(Number(v)) ? Number(v) : v] }))
      const conn = await c()
      const r = await api<CodeStartRes>(conn, 'POST', '/api/claude-code/sessions', {
        path, engine, prompt, ...(f.values.model ? { model: f.values.model } : {}), ...(f.values.effort ? { effort: f.values.effort } : {}), ...(f.values.mode ? { mode: f.values.mode } : {}),
        ...(f.values.worktree ? { workspace: 'new' } : f.values['no-worktree'] ? { workspace: 'current' } : {}), ...(f.values.bot ? { botId: f.values.bot } : {}), ...(f.values.machine ? { machineId: f.values.machine } : {}), ...(Object.keys(cc).length ? { cc } : {}),
      }, { ms: 120_000 })
      if (f.values.title) await api(conn, 'PATCH', `/api/claude-code/sessions/${encodeURIComponent(r.id)}`, { title: f.values.title })
      if (f.values.wait && prompt) { if (!g.json) out(`Started ${r.id}`); return waitTurn(conn, r.id, g, { timeoutS: f.values.timeout ? Number(f.values.timeout) : undefined }) }
      if (g.json) printJson(r); else out(`${r.id}  ${f.values.title ?? r.title}`)
      return 0
    }
    case 'send': {
      const f = flags(rest, { options: { ...opts, steer: { type: 'boolean' }, fresh: { type: 'boolean' } } })
      const [id, ...m] = f.positionals
      if (!id || !m.length) throw new CliError('Usage: tabs thread send <id> <message|-> [--wait] [--steer] [--fresh]')
      const text = m.join(' ') === '-' ? await stdinText() : m.join(' ')
      const conn = await c(), enc = encodeURIComponent(id)
      const s = await get(conn, id)
      if (f.values.fresh) {
        if (s.waiting) throw new CliError(`The session waits for you (${s.waiting.title}). Answer it first, then send with --fresh.`, 2)
        await api(conn, 'POST', `/api/claude-code/sessions/${enc}/clear`, { keepTitle: true })
      }
      if (s.waiting?.kind === 'question' || s.waiting?.kind === 'resume') { // a question waits: this message is the answer, not a new turn
        const q = await api<CodeQuestionCard | null>(conn, 'GET', `/api/claude-code/sessions/${enc}/question`)
        if (q) { await api(conn, 'POST', `/api/claude-code/sessions/${enc}/question`, { entryId: q.entryId, answers: answerJson(q.questions, text) }); if (!g.json) out('Answered.') }
      } else if (s.waiting?.kind === 'approval') {
        throw new CliError(`The session waits for an approval (${s.waiting.title}). Approve or deny it in Tabs; a message would not answer it.`, 2)
      } else {
        const r = await api<{ ok: true; queued?: boolean }>(conn, 'POST', `/api/claude-code/sessions/${enc}/send`, { text, ...(f.values.steer ? { steer: true } : {}) })
        if (!f.values.wait) { if (g.json) printJson(r); else out(r.queued ? 'Queued behind the running turn.' : 'Sent.') }
      }
      return f.values.wait ? waitTurn(conn, id, g, { timeoutS: f.values.timeout ? Number(f.values.timeout) : undefined }) : 0
    }
    case 'configure': {
      const f = flags(rest, { options: { json: { type: 'boolean' }, model: { type: 'string' }, effort: { type: 'string' }, fast: { type: 'boolean' }, 'no-fast': { type: 'boolean' } } })
      const id = f.positionals[0]; if (!id) throw new CliError('Usage: tabs thread configure <id> [--model <id>] [--effort <level>] [--fast]')
      const body = { ...(f.values.model ? { model: f.values.model } : {}), ...(f.values.effort ? { effort: f.values.effort } : {}), ...(f.values.fast ? { fast: true } : f.values['no-fast'] ? { fast: false } : {}) }
      if (!Object.keys(body).length) throw new CliError('Nothing to change: give --model, --effort or --fast.')
      const r = await api<{ applied?: string }>(await c(), 'POST', `/api/claude-code/sessions/${encodeURIComponent(id)}/model`, body)
      if (g.json) printJson(r); else out(`Done${r.applied ? ` (${r.applied === 'now' ? 'applies now' : 'applies on the next turn'})` : ''}.`)
      return 0
    }
    case 'settle': case 'unsettle': {
      const id = rest[0]; if (!id) throw new CliError(`Usage: tabs thread ${sub} <id>`)
      await api(await c(), 'POST', `/api/claude-code/sessions/${encodeURIComponent(id)}/settle`, { on: sub === 'settle' })
      out(sub === 'settle' ? 'Settled.' : 'Back in the list.')
      return 0
    }
    case 'stop': {
      const id = rest[0]; if (!id) throw new CliError('Usage: tabs thread stop <id>')
      await api(await c(), 'POST', `/api/claude-code/sessions/${encodeURIComponent(id)}/interrupt`)
      out('Stopped the current turn.')
      return 0
    }
    default: out(THREAD_USAGE); return sub ? 2 : 0
  }
}
