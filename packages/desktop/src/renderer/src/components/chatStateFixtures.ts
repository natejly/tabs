import type { Agent, Entry, EntryBody, PlanItem } from '@boathouse/protocol'
import { FIXTURE_BOT } from '../lib/artColors'
import type { WorkItem } from '../lib/backgroundWork'

/** Static fixtures for the `#chat-states` gallery. Typed against the real protocol, so a changed entry shape fails typecheck here. */
export const BOT_ID = 'fx-bot'
// Never read: the gallery's fixed clock keeps relative times and durations identical across screenshots.
export const NOW = Date.UTC(2026, 10, 17, 12, 0, 0)

export const BOT = { id: BOT_ID, name: 'Pebble', emoji: '🪨', color: FIXTURE_BOT, instructions: '', model: 'anthropic:claude-sonnet-4-5', kind: 'bot', isMain: true, status: 'working', currentSessionId: 's1' } as unknown as Agent

let seq = 0
export const entry = (body: EntryBody, id = `fx-${++seq}`): Entry => ({ seq, updatedSeq: seq, entryId: id, agentId: BOT_ID, sessionId: 's1', body, createdAt: NOW - 60_000 })

const tool = (name: string, input: unknown, status: 'running' | 'done' | 'error' | 'pending_approval', extra: { output?: string; ms?: number } = {}): Entry =>
  entry({ kind: 'tool_call', toolUseId: `tu-${seq + 1}`, name, input, status, ...(extra.output ? { output: extra.output } : {}), startedAt: NOW - 5000, ...(status === 'running' || status === 'pending_approval' ? {} : { endedAt: NOW - 5000 + (extra.ms ?? 800) }) })

const LONG_MD = `Here is the plan for the **migration**. It has three parts:

1. Back up the database
2. Run the migration
3. Verify the row counts

\`\`\`ts
const rows = db.prepare('SELECT count(*) AS n FROM entries').get()
console.log(rows.n)
\`\`\`

| Step | Owner | Status |
| --- | --- | --- |
| Backup | Pebble | Done |
| Migrate | Pebble | Running |
| Verify | You | Waiting |

Tell me if you want any step changed before I start.`

export const userMsg = (text: string) => entry({ kind: 'user_message', text, initiator: 'user' })
export const assistantMsg = (text: string, streaming = false) => entry({ kind: 'assistant_text', text, streaming })

export const messages = {
  user: [userMsg('Can you back up the database before the migration?')],
  assistant: [assistantMsg('Done. The backup is in the usual folder, 14 MB.')],
  long: [assistantMsg(LONG_MD)],
  streaming: [assistantMsg('Checking the migration files and comparing them with what is already applied', true)],
}

export const thinking = {
  streaming: entry({ kind: 'thinking', summary: 'The owner wants a backup first. I should check whether one already exists before writing another.', streaming: true }),
  done: entry({ kind: 'thinking', summary: 'The owner wants a backup first. I should check whether one already exists before writing another. None found, so I will create one and then migrate.', streaming: false, ms: 12_000 }),
}

const LONG_CMD = 'find . -name "*.ts" -not -path "./node_modules/*" -not -path "./dist/*" -print0 | xargs -0 grep -n "resolveApproval" | sort | uniq -c | sort -rn | head -50 && echo done'
export const tools = {
  running: [tool('Bash', { command: 'pnpm test' }, 'running'), tool('Read', { file_path: 'src/db.ts' }, 'running'), tool('Bash', { command: 'git status' }, 'done')],
  done: [tool('Bash', { command: 'ls backups' }, 'done', { output: 'a.db\nb.db' }), tool('Bash', { command: 'du -sh backups' }, 'done', { output: '14M backups' }), tool('Bash', { command: 'git status' }, 'done', { output: 'clean' })],
  failedMany: [tool('Bash', { command: 'ls backups' }, 'done'), tool('Bash', { command: 'pnpm migrate' }, 'error', { output: 'Error: no such table: entries' }), tool('Read', { file_path: 'notes.md' }, 'error', { output: 'ENOENT' })],
  failed: [tool('Bash', { command: 'ls backups' }, 'done'), tool('Bash', { command: 'pnpm migrate' }, 'error', { output: 'Error: no such table: entries' }), tool('Bash', { command: 'git status' }, 'done')],
  single: [tool('Bash', { command: LONG_CMD }, 'done', { output: '3 src/api.ts\n1 src/http.ts', ms: 2400 })],
}

type A = Extract<EntryBody, { kind: 'approval' }>
const approval = (id: string, over: Partial<A> = {}): Entry => entry({
  kind: 'approval', approvalId: id, toolUseId: `tu-${id}`, surface: 'host_shell', title: 'Run a command on nates-computer?', summary: 'Deletes the build folder and rebuilds it.', detail: '', status: 'pending',
  presentation: { title: 'Run a command on nates-computer?', summary: 'Deletes the build folder and rebuilds it.', fields: [{ label: 'Command', value: 'rm -rf build\npnpm install\npnpm build' }] },
  intent: 'Rebuild from a clean folder so the migration compiles', actionHash: 'h', ...over,
}) 
export const approvals = {
  pending: approval('ap-pending', { chatScope: 'Bash: pnpm build*' }),
  approved: approval('ap-approved', { status: 'approved', decidedBy: 'user' }),
  denied: approval('ap-denied', { status: 'denied', decidedBy: 'user' }),
  expired: approval('ap-expired', { status: 'expired' }),
  // Server form after the fix: the element is named, no ref.
  browserNamed: approval('ap-browser-named', { status: 'approved', decidedBy: 'user', surface: 'browser', toolName: 'boathouse_browser', title: "Use the Bot's browser?", summary: 'Click "Send request" on 127.0.0.1', presentation: { title: "Use the Bot's browser?", fields: [{ label: 'Action', value: 'Click "Send request"' }, { label: 'Site', value: '127.0.0.1' }] } }),
  // A row saved before the fix: the summary carries the ref, the desktop strips it.
  browserLegacy: approval('ap-browser-legacy', { status: 'approved', decidedBy: 'user', surface: 'browser', toolName: 'boathouse_browser', title: "Use the Bot's browser?", summary: 'Click [e1] on 127.0.0.1', presentation: { title: "Use the Bot's browser?", fields: [{ label: 'Site', value: '127.0.0.1' }] } }),
  // Chrome extension refs are bare numbers.
  browserLegacyChrome: approval('ap-browser-legacy-chrome', { status: 'approved', decidedBy: 'user', surface: 'browser', toolName: 'chrome', title: 'Use your Chrome?', summary: 'Click [12] on example.com', presentation: { title: 'Use your Chrome?', fields: [{ label: 'Site', value: 'example.com' }] } }),
  browser: approval('ap-browser', { surface: 'outbound', title: 'Click "Buy now" on shop.example?', summary: 'The Bot wants to click a button on a page in your Chrome.', presentation: { title: 'Click "Buy now" on shop.example?', summary: 'The Bot wants to click a button on a page in your Chrome.', items: [{ icon: 'globe', primary: 'shop.example', secondary: 'Checkout', meta: 'Chrome' }], fields: [{ label: 'Step', value: 'Click "Buy now"' }] }, toolName: 'chrome', remember: 'Always allow shop.example' }),
}

const item = (id: string, content: string, status: PlanItem['status'], extra: Partial<PlanItem> = {}): PlanItem => ({ id, content, status, ...extra })
export const plans: Record<'collapsed' | 'expanded' | 'running' | 'done' | 'needs' | 'stopped', { todos: PlanItem[]; stopped?: boolean; approval?: boolean; busy: boolean }> = {
  collapsed: { busy: true, todos: [item('s1', 'Back up the database', 'completed'), item('s2', 'Run the migration', 'in_progress'), item('s3', 'Verify row counts', 'pending')] },
  expanded: { busy: true, todos: [item('s1', 'Back up the database', 'completed', { result: '14 MB' }), item('s2', 'Run the migration', 'in_progress'), item('s3', 'Verify row counts', 'pending'), item('s4', 'Write the release note', 'pending')] },
  running: { busy: true, todos: [item('s1', 'Back up the database', 'completed'), item('s2', 'Run the migration', 'in_progress'), item('s3', 'Verify row counts', 'pending')] },
  done: { busy: false, todos: [item('s1', 'Back up the database', 'completed'), item('s2', 'Run the migration', 'completed'), item('s3', 'Verify row counts', 'completed')] },
  needs: { busy: true, approval: true, todos: [item('s1', 'Back up the database', 'completed'), item('s2', 'Run the migration', 'in_progress'), item('s3', 'Verify row counts', 'pending')] },
  stopped: { busy: false, stopped: true, todos: [item('s1', 'Back up the database', 'completed'), item('s2', 'Run the migration', 'pending', { reason: 'Stopped before it finished' }), item('s3', 'Verify row counts', 'pending')] },
}
export const planEntry = (todos: PlanItem[], stopped?: boolean): Entry => entry({ kind: 'plan', todos, ...(stopped ? { stopped: true } : {}) }, 'fx-plan')
export const pendingApprovalEntry = approvals.pending

export const delivered = {
  digest: entry({ kind: 'digest', items: [{ entryId: '', source: 'Routine', why: 'Daily', preview: 'Three new emails from Dana about Thursday.' }, { entryId: '', source: 'Heartbeat', why: 'Check-in', preview: 'The backup finished without errors.' }] }),
  suggestion: entry({ kind: 'suggestion', suggestionId: 'sg-1', suggestionKind: 'routine', title: 'Run a backup every night?', reason: 'You asked for a backup three times this week.', status: 'open', payload: { kind: 'routine', name: 'Nightly backup', cron: '0 2 * * *', prompt: 'Back up the database.' } } as unknown as EntryBody),
}

export const background: WorkItem[] = [
  { id: 'a1', kind: 'agent', label: 'Fix login', startedAt: NOW - 90_000, note: 'Sonnet 4.5', opens: true },
  { id: 'a2', kind: 'agent', label: 'Check the other callers', startedAt: NOW - 60_000, opens: true },
  { id: 'c1', kind: 'command', label: 'pnpm dev', startedAt: NOW - 45_000 },
  { id: 'm1', kind: 'monitor', label: 'Errors in the server log', startedAt: NOW - 30_000 },
]
