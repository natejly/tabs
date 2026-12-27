import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { fontOk, passwordNeeded, type InspectKind } from '../../lib/inspect'
import { mediaType } from '../../lib/quicklook'
import { fmtSize } from '../../lib/uploads'
import { Button, Select, Skeleton } from '../../ui'
import { PasswordPrompt } from './PasswordPrompt'
import { Transcript } from './Transcript'
import { t, localeTag } from '../../../../shared/i18n'
import { dayText } from '../../lib/timeFormat'

type Cell = string | number | null
interface Listing { volume?: string; entries: { name: string; size: number; dir: boolean; modified?: number }[]; truncated: boolean }
type Entry = { kind: 'text'; text: string } | { kind: 'image'; mediaType: string; base64: string } | { kind: 'none'; reason: string }
interface Db { tables: string[]; table: string; columns: string[]; rows: Cell[][]; total: number; page: number }
interface Book { chapters: { title: string }[]; chapter: number; html: string; text: string }
const PAGE = 50

/** Read-only viewers for files the server opens (archives, SQLite, EPUB) and those that run here (font specimen, audio, video). All bytes are data: nothing in them is run. */
export default function InspectView({ kind, base, name, load, transcript }: { kind: InspectKind; base: string; name: string; load(): Promise<ArrayBuffer>; /** An audio file the server can transcribe (a chat attachment). */ transcript?: boolean }) {
  if (kind === 'archive') return <Archive base={base} />
  if (kind === 'sqlite') return <Sqlite base={base} />
  if (kind === 'epub') return <Epub base={base} />
  if (kind === 'font') return <Font load={load} name={name} />
  if (kind === 'audio' && transcript) return <div className="inspect with-transcript"><Media kind={kind} load={load} name={name} /><Transcript base={base} /></div>
  return <Media kind={kind} load={load} name={name} />
}

function useRemote<T>(base: string, params: Record<string, string | number | undefined>, password?: string, skip = false) {
  const [data, setData] = useState<T | null>(null), [err, setErr] = useState<string | null>(null), [pw, setPw] = useState<'required' | 'incorrect' | undefined>()
  const key = JSON.stringify(params)
  useEffect(() => {
    if (skip) return
    let dead = false
    setErr(null); setPw(undefined)
    api.inspect<T>(base, JSON.parse(key), password).then((d) => { if (!dead) setData(d) }).catch((e) => { if (dead) return; const n = passwordNeeded(e); if (n) setPw(n); else setErr(errText(e)) })
    return () => { dead = true }
  }, [base, key, password, skip])
  return { data, err, pw }
}

function Archive({ base }: { base: string }) {
  const [open, setOpen] = useState<string | undefined>()
  const [password, setPassword] = useState<string | undefined>()
  const list = useRemote<Listing>(base, {}, password)
  const entry = useRemote<{ entry: Entry }>(base, open ? { entry: open } : { entry: undefined }, password, !open)
  if (list.pw) return <PasswordPrompt incorrect={list.pw === 'incorrect'} onSubmit={setPassword} />
  if (list.err) return <div className="viewer-err error-text" role="alert">{list.err}</div>
  if (!list.data) return <Skeleton lines={6} />
  if (open) {
    const e = entry.data?.entry
    return (
      <div className="inspect">
        <div className="inspect-bar"><Button size="sm" variant="ghost" onClick={() => setOpen(undefined)}>{t('Back to archive')}</Button><span className="hint">{open}</span></div>
        {entry.err ? <div className="viewer-err error-text" role="alert">{entry.err}</div>
          : !e ? <Skeleton lines={4} />
          : e.kind === 'text' ? <pre className="viewer-source">{e.text}</pre>
          : e.kind === 'image' ? <div className="image-view"><img src={`data:${e.mediaType};base64,${e.base64}`} alt={open} /></div>
          : <p className="hint pad">{t('No preview: {reason}.', { reason: e.reason })}</p>}
      </div>
    )
  }
  return (
    <div className="inspect">
      {list.data.volume ? <div className="inspect-bar"><span className="hint">{t('Volume: {volume}', { volume: list.data.volume })}</span></div> : null}
      <table className="inspect-table">
        <thead><tr><th>{t('Name')}</th><th>{t('Size')}</th><th>{t('Modified')}</th></tr></thead>
        <tbody>{list.data.entries.map((e) => (
          <tr key={e.name}>
            <td>{e.dir ? <span>{e.name}/</span> : <button type="button" className="link" onClick={() => setOpen(e.name)}>{e.name}</button>}</td>
            <td>{e.dir ? '' : fmtSize(e.size)}</td>
            <td>{e.modified ? dayText(e.modified) : ''}</td>
          </tr>))}</tbody>
      </table>
      {list.data.truncated && <p className="hint pad">{t('Showing the first 5,000 entries.')}</p>}
    </div>
  )
}

function Sqlite({ base }: { base: string }) {
  const [table, setTable] = useState<string | undefined>(), [page, setPage] = useState(0)
  const { data, err } = useRemote<Db>(base, { table, page })
  if (err) return <div className="viewer-err error-text" role="alert">{err}</div>
  if (!data) return <Skeleton lines={6} />
  const last = Math.max(0, Math.ceil(data.total / PAGE) - 1)
  return (
    <div className="inspect">
      <div className="inspect-bar">
        <Select label={t('Table')} value={data.table} options={data.tables} onChange={(t) => { setTable(t); setPage(0) }} />
        <span className="hint">{t('{total} rows · page {v1} of {v2}', { total: data.total, v1: data.page + 1, v2: last + 1 })}</span>
        <Button size="sm" variant="ghost" disabled={page <= 0} onClick={() => setPage(page - 1)}>{t('Previous')}</Button>
        <Button size="sm" variant="ghost" disabled={page >= last} onClick={() => setPage(page + 1)}>{t('Next')}</Button>
      </div>
      {!data.table ? <p className="hint pad">{t('This database has no tables.')}</p> : (
        <table className="inspect-table">
          <thead><tr>{data.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{data.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v === null ? <span className="hint">{t('NULL')}</span> : String(v)}</td>)}</tr>)}</tbody>
        </table>
      )}
    </div>
  )
}

const SIZES = [13, 15, 16, 18, 21, 25]
/** Read-aloud: the chapter's plain text goes to the system voice a paragraph at a time (long single utterances are cut off by some engines). Stops with the chapter or the viewer. */
function useNarration(text: string | undefined) {
  const [speaking, setSpeaking] = useState(false)
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
  const stop = () => { synth?.cancel(); setSpeaking(false) }
  useEffect(() => { stop(); return () => synth?.cancel() }, [text]) // eslint-disable-line react-hooks/exhaustive-deps
  const start = () => {
    if (!synth || !text) return
    synth.cancel()
    const parts = text.split(/\n+/).map((t) => t.trim()).filter(Boolean)
    parts.forEach((t, i) => { const u = new SpeechSynthesisUtterance(t); if (i === parts.length - 1) u.onend = () => setSpeaking(false); u.onerror = () => setSpeaking(false); synth.speak(u) })
    setSpeaking(parts.length > 0)
  }
  return { can: !!synth, speaking, toggle: () => (speaking ? stop() : start()) }
}

function Epub({ base }: { base: string }) {
  const [chapter, setChapter] = useState(0), [size, setSize] = useState(2)
  const { data, err } = useRemote<Book>(base, { chapter })
  const voice = useNarration(data?.text)
  if (err) return <div className="viewer-err error-text" role="alert">{err}</div>
  if (!data) return <Skeleton lines={6} />
  const last = data.chapters.length - 1
  // No scripts, no network: the sandbox has no allow-* flags and the CSP allows only inline styles and data: pictures, audio and video that came out of the book itself.
  const doc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:"><style>body{font:${SIZES[size]}px/1.6 serif;max-width:42em;margin:1em auto;padding:0 1em}img,video{max-width:100%;height:auto}audio{width:100%}</style>${data.html}`
  return (
    <div className="inspect">
      <div className="inspect-bar">
        <Button size="sm" variant="ghost" disabled={chapter <= 0} onClick={() => setChapter(chapter - 1)}>{t('Previous')}</Button>
        <Select label={t('Chapter')} value={String(data.chapter)} options={data.chapters.map((c, i) => ({ value: String(i), label: c.title }))} onChange={(v) => setChapter(Number(v))} />
        <Button size="sm" variant="ghost" disabled={chapter >= last} onClick={() => setChapter(chapter + 1)}>{t('Next')}</Button>
        <Button size="sm" variant="ghost" aria-label={t('Smaller text')} disabled={size <= 0} onClick={() => setSize(size - 1)}>A−</Button>
        <Button size="sm" variant="ghost" aria-label={t('Larger text')} disabled={size >= SIZES.length - 1} onClick={() => setSize(size + 1)}>A+</Button>
        {voice.can && <Button size="sm" variant="ghost" aria-pressed={voice.speaking} onClick={voice.toggle}>{voice.speaking ? t('Stop reading') : t('Read aloud')}</Button>}
      </div>
      <iframe className="inspect-frame" title={t('EPUB chapter')} sandbox="" srcDoc={doc} />
    </div>
  )
}

function useObjectUrl(load: () => Promise<ArrayBuffer>, type: string, check?: (b: ArrayBuffer) => boolean) {
  const [url, setUrl] = useState<string | null>(null), [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let u: string | undefined, dead = false
    load().then((b) => {
      if (dead) return
      if (check && !check(b)) return setErr('This is not a valid font file, or it is over 10 MB.')
      setUrl((u = URL.createObjectURL(new Blob([b], { type }))))
    }).catch((e) => setErr(errText(e)))
    return () => { dead = true; if (u) URL.revokeObjectURL(u) }
  }, [load, type, check])
  return { url, err }
}

const SAMPLE = 'The quick brown fox jumps over the lazy dog'
function Font({ load, name }: { load(): Promise<ArrayBuffer>; name: string }) {
  const { url, err } = useObjectUrl(load, 'font/ttf', fontOk)
  const [family] = useState(() => `spec-${Math.random().toString(36).slice(2)}`)
  const [ready, setReady] = useState<boolean | null>(null)
  useEffect(() => {
    if (!url) return
    const f = new FontFace(family, `url(${url})`)
    let dead = false
    f.load().then(() => { document.fonts.add(f); if (!dead) setReady(true) }).catch(() => { if (!dead) setReady(false) })
    return () => { dead = true; document.fonts.delete(f) }
  }, [url, family])
  if (err || ready === false) return <p className="hint pad">{err ?? t('This font could not be read.')}</p>
  if (!ready) return <Skeleton lines={3} />
  return (
    <div className="inspect font-specimen" style={{ fontFamily: family }} aria-label={`Specimen of ${name}`}>
      {[48, 32, 22, 16, 12].map((px) => <p key={px} style={{ fontSize: px }}>{SAMPLE}</p>)}
      <p style={{ fontSize: 24 }}>{'ABCDEFGHIJKLMNOPQRSTUVWXYZ'}<br />{'abcdefghijklmnopqrstuvwxyz'}<br />0123456789</p>
    </div>
  )
}

function Media({ kind, load, name }: { kind: 'audio' | 'video'; load(): Promise<ArrayBuffer>; name: string }) {
  const { url, err } = useObjectUrl(load, mediaType(name))
  if (err) return <div className="viewer-err error-text" role="alert">{err}</div>
  if (!url) return <Skeleton lines={2} />
  return <div className="inspect-media">{kind === 'video' ? <video controls src={url} aria-label={name} /> : <audio controls src={url} aria-label={name} />}</div>
}
