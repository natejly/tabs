import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { fontOk, type InspectKind } from '../../lib/inspect'
import { fmtSize } from '../../lib/uploads'
import { Button, Select, Skeleton } from '../../ui'

type Cell = string | number | null
interface Listing { entries: { name: string; size: number; dir: boolean; modified?: number }[]; truncated: boolean }
type Entry = { kind: 'text'; text: string } | { kind: 'image'; mediaType: string; base64: string } | { kind: 'none'; reason: string }
interface Db { tables: string[]; table: string; columns: string[]; rows: Cell[][]; total: number; page: number }
interface Book { chapters: { title: string }[]; chapter: number; html: string }
const PAGE = 50

/** Read-only viewers for files the server opens (archives, SQLite, EPUB) and two that run here (font specimen, audio). All bytes are data: nothing in them is run. */
export default function InspectView({ kind, base, name, load }: { kind: InspectKind; base: string; name: string; load(): Promise<ArrayBuffer> }) {
  if (kind === 'archive') return <Archive base={base} />
  if (kind === 'sqlite') return <Sqlite base={base} />
  if (kind === 'epub') return <Epub base={base} />
  if (kind === 'font') return <Font load={load} name={name} />
  return <Audio load={load} />
}

function useRemote<T>(base: string, params: Record<string, string | number | undefined>) {
  const [data, setData] = useState<T | null>(null), [err, setErr] = useState<string | null>(null)
  const key = JSON.stringify(params)
  useEffect(() => {
    let dead = false
    setErr(null)
    api.inspect<T>(base, JSON.parse(key)).then((d) => { if (!dead) setData(d) }).catch((e) => { if (!dead) setErr(errText(e)) })
    return () => { dead = true }
  }, [base, key])
  return { data, err }
}

function Archive({ base }: { base: string }) {
  const [open, setOpen] = useState<string | undefined>()
  const list = useRemote<Listing>(base, {})
  const entry = useRemote<{ entry: Entry }>(base, open ? { entry: open } : { entry: undefined })
  if (list.err) return <div className="viewer-err error-text" role="alert">{list.err}</div>
  if (!list.data) return <Skeleton lines={6} />
  if (open) {
    const e = entry.data?.entry
    return (
      <div className="inspect">
        <div className="inspect-bar"><Button size="sm" variant="ghost" onClick={() => setOpen(undefined)}>Back to archive</Button><span className="hint">{open}</span></div>
        {entry.err ? <div className="viewer-err error-text" role="alert">{entry.err}</div>
          : !e ? <Skeleton lines={4} />
          : e.kind === 'text' ? <pre className="viewer-source">{e.text}</pre>
          : e.kind === 'image' ? <div className="image-view"><img src={`data:${e.mediaType};base64,${e.base64}`} alt={open} /></div>
          : <p className="hint pad">No preview: {e.reason}.</p>}
      </div>
    )
  }
  return (
    <div className="inspect">
      <table className="inspect-table">
        <thead><tr><th>Name</th><th>Size</th><th>Modified</th></tr></thead>
        <tbody>{list.data.entries.map((e) => (
          <tr key={e.name}>
            <td>{e.dir ? <span>{e.name}/</span> : <button type="button" className="link" onClick={() => setOpen(e.name)}>{e.name}</button>}</td>
            <td>{e.dir ? '' : fmtSize(e.size)}</td>
            <td>{e.modified ? new Date(e.modified).toLocaleDateString() : ''}</td>
          </tr>))}</tbody>
      </table>
      {list.data.truncated && <p className="hint pad">Showing the first 5,000 entries.</p>}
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
        <Select label="Table" value={data.table} options={data.tables} onChange={(t) => { setTable(t); setPage(0) }} />
        <span className="hint">{data.total} rows · page {data.page + 1} of {last + 1}</span>
        <Button size="sm" variant="ghost" disabled={page <= 0} onClick={() => setPage(page - 1)}>Previous</Button>
        <Button size="sm" variant="ghost" disabled={page >= last} onClick={() => setPage(page + 1)}>Next</Button>
      </div>
      {!data.table ? <p className="hint pad">This database has no tables.</p> : (
        <table className="inspect-table">
          <thead><tr>{data.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{data.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v === null ? <span className="hint">NULL</span> : String(v)}</td>)}</tr>)}</tbody>
        </table>
      )}
    </div>
  )
}

function Epub({ base }: { base: string }) {
  const [chapter, setChapter] = useState(0)
  const { data, err } = useRemote<Book>(base, { chapter })
  if (err) return <div className="viewer-err error-text" role="alert">{err}</div>
  if (!data) return <Skeleton lines={6} />
  const last = data.chapters.length - 1
  // No scripts, no network: the sandbox has no allow-* flags and the CSP allows only inline styles and data images.
  const doc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>body{font:16px/1.6 serif;max-width:42em;margin:1em auto;padding:0 1em}</style>${data.html}`
  return (
    <div className="inspect">
      <div className="inspect-bar">
        <Button size="sm" variant="ghost" disabled={chapter <= 0} onClick={() => setChapter(chapter - 1)}>Previous</Button>
        <Select label="Chapter" value={String(data.chapter)} options={data.chapters.map((c, i) => ({ value: String(i), label: c.title }))} onChange={(v) => setChapter(Number(v))} />
        <Button size="sm" variant="ghost" disabled={chapter >= last} onClick={() => setChapter(chapter + 1)}>Next</Button>
      </div>
      <iframe className="inspect-frame" title="EPUB chapter" sandbox="" srcDoc={doc} />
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
  if (err || ready === false) return <p className="hint pad">{err ?? 'This font could not be read.'}</p>
  if (!ready) return <Skeleton lines={3} />
  return (
    <div className="inspect font-specimen" style={{ fontFamily: family }} aria-label={`Specimen of ${name}`}>
      {[48, 32, 22, 16, 12].map((px) => <p key={px} style={{ fontSize: px }}>{SAMPLE}</p>)}
      <p style={{ fontSize: 24 }}>ABCDEFGHIJKLMNOPQRSTUVWXYZ<br />abcdefghijklmnopqrstuvwxyz<br />0123456789</p>
    </div>
  )
}

function Audio({ load }: { load(): Promise<ArrayBuffer> }) {
  const { url, err } = useObjectUrl(load, 'audio/mpeg')
  if (err) return <div className="viewer-err error-text" role="alert">{err}</div>
  return url ? <div className="inspect pad"><audio controls src={url} /></div> : <Skeleton lines={2} />
}
