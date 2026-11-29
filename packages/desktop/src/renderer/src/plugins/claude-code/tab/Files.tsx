import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { errText } from '../../../api'
import { Icon } from '../../../components/icons'
import { loadHighlight } from '../../../components/Markdown'
import { langOf } from '../../../lib/fileReview'
import { Banner, Button, Checkbox, EmptyState, Skeleton, Tip } from '../../../ui'
import type { TabCtx } from './index'
import { viewApi, type FileEntry, type Listing, type Preview } from './viewApi'
import './view.css'

type Node = Listing | 'loading' | { err: string }
const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

/** The preview's text, highlighted when the grammar is loaded (plain until then and for big files). */
function useHighlighted(name: string, text: string): ReactNode {
  const [hl, setHl] = useState<typeof import('../../../lib/highlight') | null>(null)
  useEffect(() => { void loadHighlight().then(setHl).catch(() => {}) }, [])
  const lang = langOf(name)
  return useMemo(() => (hl && lang && text.length < 20_000 ? hl.highlightCode(lang, text) : null) ?? text, [hl, lang, text])
}

function Code({ name, text }: { name: string; text: string }) {
  const body = useHighlighted(name, text)
  const lines = Math.max(1, text.replace(/\n$/, '').split('\n').length)
  return (
    <div className="fr-code" data-testid="files-code">
      <pre className="fr-gutter" aria-hidden="true">{Array.from({ length: lines }, (_, i) => i + 1).join('\n')}</pre>
      <pre className="fr-src"><code>{body}</code></pre>
    </div>
  )
}

function PreviewPane({ session, path, onBack }: { session: TabCtx['session']; path: string; onBack: () => void }) {
  const [p, setP] = useState<Preview | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setP(null); setErr(null); let live = true; viewApi.file(session.id, path).then((x) => live && setP(x), (e) => live && setErr(errText(e))); return () => { live = false } }, [session.id, path])
  const name = path.split('/').pop() ?? path
  const editor = typeof window.desktop?.openInEditor === 'function'
  return (
    <div className="fv-preview" data-testid="files-preview">
      <div className="fv-head">
        <Button size="sm" variant="ghost" className="fv-back" onClick={onBack}>Files</Button>
        <span className="fv-path truncate" title={path}>{path}</span>
        {p && <span className="hint tnum">{kb(p.size)}</span>}
        {editor && <Button size="sm" variant="ghost" icon="code" onClick={() => void window.desktop.openInEditor(`${session.cwd.replace(/\/$/, '')}/${path}`).catch(() => {})}>Open in editor</Button>}
      </div>
      {err ? <div className="fv-note"><Banner kind="error">{err}</Banner></div>
        : !p ? <div className="fv-note"><Skeleton lines={4} /></div>
        : p.binary ? <p className="hint fv-note">Binary file, {kb(p.size)}. Nothing to preview.</p>
        : <>
          {p.truncated && <p className="hint fv-note">Showing the first {kb(p.text.length)} of {kb(p.size)}.</p>}
          {p.text === '' ? <p className="hint fv-note">Empty file.</p> : <Code name={name} text={p.text} />}
        </>}
    </div>
  )
}

/** Files view of the coding tab: the session worktree as a read-only tree (folders load as they open) with a file preview. `.git` is never listed and ignored files are hidden until asked. */
export default function FilesView({ session }: TabCtx) {
  const id = session.id
  const [ignored, setIgnored] = useState(false)
  const [nodes, setNodes] = useState<Record<string, Node>>({})
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [sel, setSel] = useState<string | null>(null)
  const load = useCallback(async (dir: string) => {
    setNodes((n) => ({ ...n, [dir]: n[dir] && typeof n[dir] === 'object' && 'entries' in (n[dir] as object) ? n[dir]! : 'loading' }))
    try { const l = await viewApi.files(id, dir, ignored); setNodes((n) => ({ ...n, [dir]: l })) } catch (e) { setNodes((n) => ({ ...n, [dir]: { err: errText(e) } })) }
  }, [id, ignored])
  const reloadAll = useCallback(() => { setNodes({}); void load(''); for (const d of open) void load(d) }, [load, open])
  useEffect(() => { setNodes({}); setSel(null); setOpen(new Set()) }, [id])
  useEffect(() => { reloadAll() }, [id, ignored]) // eslint-disable-line react-hooks/exhaustive-deps -- a new session or the toggle re-reads what is open
  const toggle = (e: FileEntry) => {
    if (e.kind !== 'dir') return setSel(e.path)
    const next = new Set(open)
    if (next.has(e.path)) next.delete(e.path)
    else { next.add(e.path); if (!nodes[e.path]) void load(e.path) }
    setOpen(next)
  }
  const rows = (dir: string, depth: number): ReactNode => {
    const n = nodes[dir]
    if (!n || n === 'loading') return depth === 0 ? <Skeleton lines={5} /> : <li className="fv-sub hint" style={{ paddingLeft: 12 + depth * 14 }}>Loading…</li>
    if ('err' in n) return <li className="fv-sub"><Banner kind="error">{n.err}</Banner></li>
    if (n.entries.length === 0) return depth === 0 ? <EmptyState title="This folder is empty" /> : <li className="fv-sub hint" style={{ paddingLeft: 12 + depth * 14 }}>Empty</li>
    return <>
      {n.entries.map((e) => (
        <li key={e.path}>
          <Button size="sm" variant="ghost" className="fv-row" data-kind={e.kind} data-ignored={e.ignored || undefined} data-selected={sel === e.path || undefined} disabled={e.blocked}
            aria-expanded={e.kind === 'dir' ? open.has(e.path) : undefined} aria-current={sel === e.path ? 'true' : undefined} onClick={() => toggle(e)} style={{ paddingLeft: 8 + depth * 14 }}>
            <span className="fv-chev" aria-hidden="true">{e.kind === 'dir' && <Icon name="chevron" size={12} />}</span>
            <Icon name={e.kind === 'dir' ? 'folder' : 'file'} size={14} />
            <span className="truncate">{e.name}</span>
            {e.blocked && <span className="hint">hidden</span>}
          </Button>
          {e.kind === 'dir' && open.has(e.path) && <ul className="fv-list">{rows(e.path, depth + 1)}</ul>}
        </li>
      ))}
      {n.truncated && <li className="fv-sub hint">More entries than shown.</li>}
    </>
  }
  return (
    <div className="fv" data-testid="code-files" data-open={sel ? 'file' : 'tree'}>
      <div className="fv-tree">
        <div className="fv-bar">
          <strong className="truncate">Files</strong>
          <span className="grow" />
          <Checkbox checked={ignored} onChange={setIgnored} label="Show ignored" />
          <Tip label="Read the folder again"><Button size="sm" variant="ghost" icon="redo" aria-label="Refresh files" onClick={reloadAll} /></Tip>
        </div>
        <ul className="fv-list fv-root" aria-label="Worktree files">{rows('', 0)}</ul>
      </div>
      {sel ? <PreviewPane session={session} path={sel} onBack={() => setSel(null)} /> : <div className="fv-preview fv-empty"><EmptyState title="Pick a file" desc="Read-only. Open it in your editor to change it." /></div>}
    </div>
  )
}
