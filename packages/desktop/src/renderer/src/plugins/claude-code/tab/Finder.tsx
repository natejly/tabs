import { useEffect, useState } from 'react'
import { errText } from '../../../api'
import { emit } from '../../../lib/bus'
import { Banner, Checkbox, Dialog } from '../../../ui'
import { viewApi } from './viewApi'
import { t } from '../../../../../shared/i18n'

type Hit = { path: string; line: number; text: string; ranges: [number, number][] }

/** Chars of `s` with the match ranges marked. */
function Marked({ s, ranges }: { s: string; ranges: [number, number][] }) {
  const out: React.ReactNode[] = []
  let at = 0
  for (const [a, b] of ranges) { if (a < at) continue; out.push(s.slice(at, a), <mark key={a}>{s.slice(a, b)}</mark>); at = b }
  return <>{out}{s.slice(at)}</>
}

/** Go to file (⌘P): fuzzy path match over the worktree. Search in files (⌘⇧F): text matches with Match case, Whole word and Regular expression. Picking opens the file in the Files view. */
export function Finder({ id, mode, onClose, onPick, fromPalette }: { id: string; mode: 'file' | 'text'; onClose(): void; onPick(path: string, line?: number): void; /** Opened from the ⌘K palette: Esc goes back to it. */ fromPalette?: boolean }) {
  const [q, setQ] = useState('')
  const [o, setO] = useState({ matchCase: false, word: false, regex: false })
  const [files, setFiles] = useState<{ path: string; ranges: [number, number][] }[]>([])
  const [busy, setBusy] = useState(true)
  const [res, setRes] = useState<{ hits: Hit[]; files: number; truncated: boolean } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [at, setAt] = useState(0)
  useEffect(() => {
    let live = true
    setErr(null)
    if (mode === 'text' && !q) { setRes(null); setBusy(false); return }
    setBusy(true)
    let job: string | undefined
    const t = setTimeout(() => {
      const text = async () => { // the first slice arrives within ~250 ms; the rest keeps filling in until the search is done
        let r = await viewApi.grep(id, q, o)
        job = r.job
        if (!live) return
        let hits = r.hits
        setRes({ hits, files: r.files, truncated: r.truncated })
        while (!r.done && live) {
          setBusy(false)
          r = await viewApi.grepMore(id, r.job, r.next)
          if (!live) return
          hits = hits.concat(r.hits)
          setRes({ hits, files: r.files, truncated: r.truncated })
        }
        if (r.error) setErr(r.error)
      }
      const run = mode === 'file' ? viewApi.find(id, q).then((f) => live && setFiles(f)) : text()
      run.then(() => live && setAt(0), (e) => live && setErr(errText(e))).finally(() => live && setBusy(false))
    }, 150)
    return () => { live = false; clearTimeout(t); if (job) void viewApi.grepCancel(id, job).catch(() => {}) }
  }, [id, mode, q, o])
  const n = mode === 'file' ? files.length : res?.hits.length ?? 0
  const pick = (i: number) => { if (mode === 'file') { const f = files[i]; if (f) onPick(f.path) } else { const h = res?.hits[i]; if (h) onPick(h.path, h.line) } }
  useEffect(() => { // Esc from a palette-opened dialog goes back to the palette
    if (!fromPalette) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') queueMicrotask(() => emit('omnibox')) }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  }, [fromPalette])
  return (
    <Dialog bare size="lg" label={mode === 'file' ? t('Go to file') : t('Search in files')} onClose={onClose} className="fd-panel" scrimClassName="fd-scrim"
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setAt((a) => Math.min(a + 1, n - 1)) }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((a) => Math.max(a - 1, 0)) }
        else if (e.key === 'Enter') { e.preventDefault(); pick(at) }
      }}>
      <input className="ui-field ui-input fd-input" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={mode === 'file' ? t('Go to file…') : t('Search in files…')} aria-label={mode === 'file' ? t('File name') : t('Text to find')} spellCheck={false} />
      {mode === 'text' && <div className="fd-opts">
        <Checkbox checked={o.matchCase} onChange={(v) => setO({ ...o, matchCase: v })} label={t('Match case')} />
        <Checkbox checked={o.word} onChange={(v) => setO({ ...o, word: v })} label={t('Whole word')} />
        <Checkbox checked={o.regex} onChange={(v) => setO({ ...o, regex: v })} label={t('Regular expression')} />
      </div>}
      {err && <Banner kind="error">{err}</Banner>}
      <ul className="fd-list" role="listbox" aria-label={t('Results')}>
        {mode === 'file' ? files.map((f, i) => (
          <li key={f.path} role="option" aria-selected={i === at} data-active={i === at || undefined} onMouseEnter={() => setAt(i)} onClick={() => pick(i)}><span className="fd-file truncate"><Marked s={f.path} ranges={f.ranges} /></span></li>
        )) : res?.hits.map((h, i) => (
          <li key={`${h.path}:${h.line}:${i}`} role="option" aria-selected={i === at} data-active={i === at || undefined} onMouseEnter={() => setAt(i)} onClick={() => pick(i)}>
            <span className="fd-where truncate">{h.path}:{h.line}</span><code className="fd-line truncate"><Marked s={h.text} ranges={h.ranges} /></code>
          </li>
        ))}
        {busy && n === 0 && !err && <li className="hint fd-none">{mode === 'file' ? t('Indexing files…') : t('Searching…')}</li>}
        {!busy && !err && n === 0 && (mode === 'file' || res) && <li className="hint fd-none">{mode === 'file' ? t('No file matches.') : t('No matches.')}</li>}
      </ul>
      {mode === 'text' && res && n > 0 && <p className="hint fd-foot tnum">{t('{length}{v1} matches in {files} files{v3}', { length: res.hits.length, v1: res.truncated ? '+' : '', files: res.files, v3: res.truncated ? ' (more than shown)' : '' })}</p>}
    </Dialog>
  )
}
