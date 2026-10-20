import type { LibraryDocument } from '@grokbot/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { Markdown } from '../components/Markdown'
import { useApp } from '../context'
import { formatRelative } from '../lib/format'
import { EmptyState, Skeleton, SkeletonList, useNow } from '../ui'
import { ErrorBanner } from './common'

export function Library() {
  const { libraryDocId, openDocument } = useApp()
  const [docs, setDocs] = useState<LibraryDocument[] | null>(null)
  const [doc, setDoc] = useState<LibraryDocument | null>(null)
  const [docLoading, setDocLoading] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const now = useNow(60_000)

  const loadDocs = useCallback(() => {
    setErr(null)
    api.documents().then(setDocs).catch((e) => { setErr(e); setDocs((d) => d ?? []) })
  }, [])
  useEffect(loadDocs, [loadDocs])

  useEffect(() => {
    if (!libraryDocId) { setDoc(null); return }
    setDocLoading(true)
    api.document(libraryDocId).then(setDoc).catch((e) => { setErr(e); setDoc(null) }).finally(() => setDocLoading(false))
  }, [libraryDocId])

  const remove = async (d: LibraryDocument) => {
    if (!confirm(`Delete "${d.title}"?`)) return
    try {
      await api.deleteDocument(d.id)
      setDocs((l) => (l ?? []).filter((x) => x.id !== d.id))
      setDoc(null)
    } catch (e) {
      setErr(e)
    }
  }

  return (
    <div className="page split">
      <div className="split-list">
        <div className="page-head"><div><h1 className="page-title">Library</h1><p className="page-desc">Documents your Bots have written.</p></div></div>
        <ErrorBanner error={err} onRetry={loadDocs} onDismiss={() => setErr(null)} />
        {docs === null ? <SkeletonList rows={4} /> : docs.length === 0 ? (
          !err && <EmptyState icon="📄" title="No documents yet" description="Ask a Bot to write one and it will appear here." />
        ) : (
          <ul className="list doc-list">
            {docs.map((d) => (
              <li key={d.id} className={`interactive ${doc?.id === d.id || libraryDocId === d.id ? 'selected' : ''}`}>
                <button className="doc-item" onClick={() => openDocument(d.id)}>
                  <span className="truncate item-title">{d.title}</span>
                  <span className="hint">{d.format === 'html' ? 'HTML' : 'Markdown'}{d.createdAt ? ` · ${formatRelative(d.createdAt, now)}` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <article className="split-view" aria-label="Document">
        {docLoading ? <Skeleton lines={6} /> : !doc ? (
          <EmptyState icon="👈" title="Select a document" description="Pick one from the list to read it here." />
        ) : (
          <>
            <div className="row gap doc-head">
              <h2 className="grow truncate">{doc.title}</h2>
              <button className="btn sm danger" onClick={() => remove(doc)}>Delete</button>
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
