import { CODE_EFFORTS, CODE_PERMISSION_MODES, type CodeCaps, type CodeControl, type CodeEffort, type CodeSession } from '@boathouse/protocol'
import { useRef, useState } from 'react'

export interface PickedFile { name: string; mime: string; data: string }
/** Files -> base64 attachments (the steer route takes 5, images and PDFs as content blocks). */
export const readFiles = (files: FileList | File[]): Promise<PickedFile[]> => Promise.all([...files].slice(0, 5).map((f) => new Promise<PickedFile>((ok, no) => {
  const r = new FileReader()
  r.onload = () => ok({ name: f.name, mime: f.type || 'application/octet-stream', data: String(r.result).split(',')[1] ?? '' })
  r.onerror = () => no(r.error)
  r.readAsDataURL(f)
})))

const MODE_LABEL: Record<string, string> = { default: 'Ask', acceptEdits: 'Accept edits', plan: 'Plan', dontAsk: "Don't ask (deny unlisted)" }
const k = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

/** Cost, tokens, context and usage for every owner (not just Dev mode). Live-terminal cost is priced from the transcript, so it says "est.". */
export function SessionStats({ s }: { s: CodeSession }) {
  const t = s.tokens
  const parts = [
    `$${s.costUsd.toFixed(2)}${s.costEstimated ? ' est.' : ''}`,
    `${k(t.input + t.cacheRead + t.cacheWrite)} in · ${k(t.output)} out`,
    ...(s.context ? [`context ${s.context.pct}% of ${k(s.context.max)}`] : []),
    ...(s.rateLimit && s.rateLimit.status !== 'allowed' ? [`usage ${s.rateLimit.status === 'rejected' ? 'limit reached' : 'near limit'}`] : []),
  ]
  return <span className="hint code-stats" aria-label="Session usage">{parts.join(' · ')}</span>
}

/** Model, effort and permission mode selects (lists come from Claude Code itself), plus compact and branch. Fits the header row; the terminal below is untouched. */
export function SessionControls({ s, caps, onControl, onBranch }: { s: CodeSession; caps?: CodeCaps; onControl(c: CodeControl): void; onBranch?(): void }) {
  const models = caps?.models ?? []
  const cur = models.find((m) => m.value === s.model || s.model?.startsWith(m.value))
  const efforts = cur?.efforts?.length ? cur.efforts : [...CODE_EFFORTS]
  return (
    <div className="row gap code-controls">
      <select aria-label="Model" value={cur?.value ?? ''} disabled={!models.length} onChange={(e) => onControl({ op: 'model', value: e.target.value || undefined })}>
        {!cur && <option value="">{s.model ?? (models.length ? 'Default model' : 'Loading models…')}</option>}
        {models.map((m) => <option key={m.value} value={m.value} title={m.description}>{m.label}</option>)}
      </select>
      <select aria-label="Effort" value={s.effort ?? ''} onChange={(e) => e.target.value && onControl({ op: 'effort', value: e.target.value as CodeEffort })}>
        <option value="">Effort: default</option>
        {efforts.map((v) => <option key={v} value={v}>Effort: {v}</option>)}
      </select>
      <select aria-label="Permission mode" value={s.permissionMode ?? 'default'} onChange={(e) => onControl({ op: 'permissionMode', value: e.target.value as (typeof CODE_PERMISSION_MODES)[number] })}>
        {!(CODE_PERMISSION_MODES as readonly string[]).includes(s.permissionMode ?? 'default') && <option value={s.permissionMode}>{s.permissionMode}</option>}
        {CODE_PERMISSION_MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
      </select>
      <button type="button" className="btn sm ghost" disabled={!s.live} onClick={() => onControl({ op: 'compact' })}>Compact</button>
      {onBranch && <button type="button" className="btn sm ghost" disabled={!s.sdkSessionId} onClick={onBranch}>Branch</button>}
    </div>
  )
}

/** Background tasks and subagents the session reported. */
export function SessionTasks({ s, onStop }: { s: CodeSession; onStop?(id: string): void }) {
  if (!s.tasks?.length) return null
  return (
    <ul className="code-tasks" aria-label="Tasks">
      {s.tasks.map((t) => <li key={t.id} className="row gap"><span className={`badge ${t.status === 'running' ? 'info' : ''}`}>{t.status}</span><span className="truncate grow">{t.description}</span>{t.status === 'running' && onStop && <button type="button" className="btn sm ghost" onClick={() => onStop(t.id)}>Stop</button>}</li>)}
    </ul>
  )
}

/** Attachment chips and the picker. Paste and drop go through SessionInput; this only lists and adds. */
export function AttachBar({ files, onAdd, onRemove }: { files: PickedFile[]; onAdd(f: PickedFile[]): void; onRemove(i: number): void }) {
  const input = useRef<HTMLInputElement>(null)
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="row gap code-attach">
      <input ref={input} type="file" multiple hidden aria-label="Attach files" onChange={(e) => { if (e.target.files) void readFiles(e.target.files).then(onAdd).catch((x) => setErr(String(x))); e.target.value = '' }} />
      <button type="button" className="btn sm ghost" onClick={() => input.current?.click()}>Attach</button>
      {files.map((f, i) => <span key={`${f.name}-${i}`} className="badge">{f.name}<button type="button" className="btn ghost icon sm" aria-label={`Remove ${f.name}`} onClick={() => onRemove(i)}>×</button></span>)}
      {err && <span className="error-text" role="alert">{err}</span>}
    </div>
  )
}

/** Old -> new as a unified diff: the shared head and tail lines stay as context, the middle is removed then added. */
export function diffLines(a: string, b: string): { t: ' ' | '-' | '+'; s: string }[] {
  const x = a ? a.split('\n') : [], y = b ? b.split('\n') : []
  let h = 0
  while (h < x.length && h < y.length && x[h] === y[h]) h++
  let t = 0
  while (t < x.length - h && t < y.length - h && x[x.length - 1 - t] === y[y.length - 1 - t]) t++
  return [...x.slice(0, h).map((s) => ({ t: ' ' as const, s })), ...x.slice(h, x.length - t).map((s) => ({ t: '-' as const, s })), ...y.slice(h, y.length - t).map((s) => ({ t: '+' as const, s })), ...x.slice(x.length - t).map((s) => ({ t: ' ' as const, s }))]
}

/** Edit / MultiEdit / Write input as a diff (Write is all additions). */
export function DiffView({ name, input }: { name: string; input: Record<string, unknown> }) {
  const file = String(input.file_path ?? input.notebook_path ?? '')
  const edits = name === 'MultiEdit' && Array.isArray(input.edits) ? (input.edits as { old_string?: string; new_string?: string }[]) : name === 'Write' ? [{ old_string: '', new_string: String(input.content ?? '') }] : [{ old_string: String(input.old_string ?? ''), new_string: String(input.new_string ?? input.new_source ?? '') }]
  return (
    <div className="code-diff" aria-label={`Diff of ${file}`}>
      <div className="hint truncate">{name} {file}</div>
      <pre>{edits.flatMap((e, i) => [...(i ? [{ t: ' ' as const, s: '…' }] : []), ...diffLines(e.old_string ?? '', e.new_string ?? '')]).slice(0, 400).map((l, i) => <div key={i} className={l.t === '+' ? 'diff-add' : l.t === '-' ? 'diff-del' : 'diff-ctx'}>{l.t} {l.s}</div>)}</pre>
    </div>
  )
}

/** TodoWrite input as a checklist. */
export function TodoList({ input }: { input: Record<string, unknown> }) {
  const todos = Array.isArray(input.todos) ? (input.todos as { content?: string; status?: string; activeForm?: string }[]) : []
  return (
    <ul className="code-todos" aria-label="Todo list">
      {todos.map((t, i) => <li key={i} data-status={t.status}><input type="checkbox" readOnly checked={t.status === 'completed'} aria-label={t.content} /> {t.status === 'in_progress' ? <strong>{t.activeForm || t.content}</strong> : t.content}</li>)}
    </ul>
  )
}

/** Owner-started session: repo, Bot and prompt are selects and a text box (known sets are selects). */
export function NewSessionForm({ repos, bots, onStart }: { repos: { id: string; label: string }[]; bots: { id: string; name: string }[]; onStart(b: { repoId: string; agentId?: string; prompt: string; worktree: 'new' | 'none' }): Promise<unknown> }) {
  const [repoId, setRepo] = useState(repos[0]?.id ?? '')
  const [agentId, setBot] = useState('')
  const [wt, setWt] = useState<'new' | 'none'>('new')
  const [prompt, setPrompt] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  if (!repos.length) return <p className="hint">Add a repo below to start a Claude Code session.</p>
  return (
    <form className="stack gap" aria-label="New Claude Code session" onSubmit={(e) => { e.preventDefault(); if (!prompt.trim()) return; setMsg(null); void onStart({ repoId, agentId: agentId || undefined, prompt: prompt.trim(), worktree: wt }).then(() => { setPrompt(''); setMsg('Started: it is in the Coding tab.') }).catch((x) => setMsg(String((x as Error)?.message ?? x))) }}>
      <div className="row gap">
        <select aria-label="Repo" value={repoId} onChange={(e) => setRepo(e.target.value)}>{repos.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select>
        <select aria-label="Bot" value={agentId} onChange={(e) => setBot(e.target.value)}><option value="">Default Bot</option>{bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <select aria-label="Worktree" value={wt} onChange={(e) => setWt(e.target.value as 'new' | 'none')}><option value="new">New worktree</option><option value="none">The repo checkout</option></select>
      </div>
      <textarea aria-label="What should Claude Code do?" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      <span className="row gap"><button type="submit" className="btn primary" disabled={!prompt.trim()}>New session</button>{msg && <span className="hint" role="status">{msg}</span>}</span>
    </form>
  )
}
