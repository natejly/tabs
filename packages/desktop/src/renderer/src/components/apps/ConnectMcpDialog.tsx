import type { AppRow } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'
import { Banner, Field, Modal } from '../../ui'

interface Review { tools: { name: string; description: string }[]; hash: string }

/** First connection of an MCP server that a plugin package declared: optional bearer token, read the tools, approve them. */
export function ConnectMcpDialog({ row, onClose, onDone }: { row: AppRow; onClose(): void; onDone(): void }) {
  const [token, setToken] = useState('')
  const [review, setReview] = useState<Review | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const body = token ? { token } : {}
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  return (
    <Modal title={`Connect ${row.name}`} onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        {review
          ? <button className="btn primary" disabled={busy} aria-busy={busy} onClick={() => run(async () => { await api.connectApp(row.id, { ...body, step: 'approve', hash: review.hash }); onDone() })}>Approve tools</button>
          : <button className="btn primary" disabled={busy || (row.connectFirst?.auth === 'bearer' && !token.trim())} aria-busy={busy} onClick={() => run(async () => setReview((await api.connectApp(row.id, body)) as unknown as Review))}>Connect</button>}
      </>
    }>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {row.connectFirst?.auth === 'bearer' && (
        <Field label="Bearer token">{(id) => <input id={id} className="input" type="password" autoComplete="off" value={token} disabled={!!review} onChange={(e) => setToken(e.target.value)} />}</Field>
      )}
      {!review && <p className="hint desc">Boathouse will connect to the server and list its tools. Nothing is approved until you say so.</p>}
      {review && (
        <section aria-label="Tools">
          <p className="hint">This server offers {review.tools.length} tool{review.tools.length === 1 ? '' : 's'}. They are third-party code: read them, then approve. They are pinned, and you review any later change.</p>
          <ul className="list">{review.tools.map((t) => <li key={t.name}><div className="stack grow"><span className="mono">{t.name}</span><span className="hint app-desc">{t.description}</span></div></li>)}</ul>
        </section>
      )}
    </Modal>
  )
}
