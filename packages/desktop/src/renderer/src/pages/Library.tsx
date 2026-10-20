import type { LibraryDocument } from '@grokbot/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../api'
import { Markdown } from '../components/Markdown'
import { useApp } from '../context'

export function Library() {
  const { libraryDocId, openDocument } = useApp()
  const [docs, setDocs] = useState<LibraryDocument[]>([])
  const [doc, setDoc] = useState<LibraryDocument | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    api.documents().then((d) => { setDocs(d); setLoaded(true) }).catch((e) => setErr(errText(e)))
  }, [])

  useEffect(() => {
    if (!libraryDocId) { setDoc(null); return }
    api.document(libraryDocId).then(setDoc).catch((e) => setErr(errText(e)))
  }, [libraryDocId])

  const remove = async (d: LibraryDocument) => {
    if (!confirm(`Delete "${d.title}"?`)) return
    try {
      await api.deleteDocument(d.id)
      setDocs((l) => l.filter((x) => x.id !== d.id))
      setDoc(null)
    } catch (e) {
      setErr(errText(e))
    }
  }

  return (
    <div className="page split">
      <div className="split-list">
        <h1>Library</h1>
        {err && <div className="error-text" role="alert">{err}</div>}
        {loaded && docs.length === 0 && <p className="empty">No documents yet. Ask a Bot to write one.</p>}
        <ul className="list">
          {docs.map((d) => (
            <li key={d.id}>
              <button className={`side-item ${doc?.id === d.id ? 'active' : ''}`} onClick={() => openDocument(d.id)}>
                <span className="side-name">{d.title}</span>
                <span className="muted">{d.format}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <article className="split-view" aria-label="Document">
        {!doc ? <p className="empty">Select a document.</p> : (
          <>
            <div className="row">
              <h2 className="grow">{doc.title}</h2>
              <button className="btn small danger" onClick={() => remove(doc)}>Delete</button>
            </div>
            {doc.format === 'html'
              ? <iframe className="doc-frame" title={doc.title} sandbox="" srcDoc={doc.content} />
              : <Markdown text={doc.content} />}
          </>
        )}
      </article>
    </div>
  )
}
