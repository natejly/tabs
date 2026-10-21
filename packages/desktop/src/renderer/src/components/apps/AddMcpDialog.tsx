import { useState } from 'react'
import { api, errText } from '../../api'
import { mcpUrlError } from '../../lib/apps'
import { Banner, Field, Modal } from '../../ui'

interface Review { tools: { name: string; description: string }[]; hash: string }

/** Name + URL + optional bearer token; Connect lists the tools; Add approves them (nothing is stored before). */
export function AddMcpDialog({ onClose, onAdded }: { onClose(): void; onAdded(id: string): void }) {
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [review, setReview] = useState<Review | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const urlErr = url ? mcpUrlError(url) : null
  const body = { name: name.trim(), url: url.trim(), ...(token ? { token } : {}) }

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null)
    try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const connect = () => run(async () => setReview((await api.connectApp('mcp', body)) as unknown as Review))
  const add = () => run(async () => {
    const r = (await api.connectApp('mcp', { ...body, step: 'approve', hash: review!.hash })) as { id: string }
    onAdded(`mcp:${r.id}`)
  })

  return (
    <Modal title="Add MCP server" onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        {review
          ? <button className="btn primary" disabled={busy} aria-busy={busy} onClick={add}>Add</button>
          : <button className="btn primary" disabled={busy || !name.trim() || !url.trim() || !!urlErr} aria-busy={busy} onClick={connect}>Connect</button>}
      </>
    }>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <Field label="Name">{(id) => <input id={id} className="input" value={name} disabled={!!review} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label="URL" error={urlErr}>{(id) => <input id={id} className="input" placeholder="https://example.com/mcp" value={url} disabled={!!review} onChange={(e) => setUrl(e.target.value)} />}</Field>
      <Field label="Bearer token (optional)">{(id) => <input id={id} className="input" type="password" autoComplete="off" value={token} disabled={!!review} onChange={(e) => setToken(e.target.value)} />}</Field>
      {review && (
        <section aria-label="Tools">
          <p className="hint">This server offers {review.tools.length} tool{review.tools.length === 1 ? '' : 's'}. They are third-party code: read them, then add. They are pinned, and you review any later change.</p>
          <ul className="list">{review.tools.map((t) => <li key={t.name}><div className="stack grow"><span className="mono">{t.name}</span><span className="hint app-desc">{t.description}</span></div></li>)}</ul>
        </section>
      )}
    </Modal>
  )
}
