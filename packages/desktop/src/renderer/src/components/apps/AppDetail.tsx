import type { AppRow, ToolPolicy } from '@grokbot/protocol'
import { useEffect, useRef, useState } from 'react'
import { api, errText, type McpServerInfo } from '../../api'
import { useApp } from '../../context'
import { runOAuth, pillOf } from '../../lib/apps'
import { formatRelative } from '../../lib/format'
import { ErrorBanner } from '../../pages/common'
import { Avatar, Segmented, Switch } from '../../ui'
import { Icon } from '../icons'
import { AppIcon } from './AppIcon'
import { ConnectMcpDialog } from './ConnectMcpDialog'
import { appViews } from './views'
import { NotifySetup } from './NotifySetup'

const POLICIES: { value: ToolPolicy; label: string }[] = [{ value: 'allow', label: 'Allow' }, { value: 'ask', label: 'Ask' }, { value: 'block', label: 'Block' }]

export function Back({ onBack }: { onBack(): void }) {
  return <button type="button" className="btn ghost sm back" onClick={onBack}><span className="chev open" style={{ transform: 'rotate(180deg)' }}><Icon name="chevron" size={11} /></span> Apps</button>
}

/** Connect (sign in) for accounts; the OAuth browser and loopback live in the desktop main process. */
async function signIn(id: string) {
  await runOAuth({
    listen: () => window.desktop.oauthListen(),
    start: async (redirectUri) => (await api.connectApp(id, { step: 'start', redirectUri })) as { url: string },
    open: (url) => window.desktop.oauthResult(url),
    finish: (code, state) => api.connectApp(id, { step: 'finish', code, state }),
  })
}

/** Memory export/import: JSON lines, the owner's way to move memories between engines. */
function MemoryMove() {
  const [note, setNote] = useState<unknown>(null)
  const pick = useRef<HTMLInputElement>(null)
  const run = async (fn: () => Promise<string>) => { try { setNote(await fn()) } catch (e) { setNote(e) } }
  const exportAll = () => run(async () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([await api.exportMemories()], { type: 'text/plain' }))
    a.download = 'memories.jsonl'
    a.click()
    URL.revokeObjectURL(a.href)
    return 'Exported'
  })
  return (
    <>
      <button type="button" className="btn sm" onClick={exportAll}>Export</button>
      <button type="button" className="btn sm" onClick={() => pick.current?.click()}>Import…</button>
      <input ref={pick} type="file" accept=".jsonl,.txt" hidden onChange={(e) => {
        const f = e.target.files?.[0]
        e.target.value = ''
        if (f) void run(async () => `Imported ${(await api.importMemories(await f.text())).imported}`)
      }} />
      {note !== null && <span className="hint" role="status">{typeof note === 'string' ? note : errText(note)}</span>}
    </>
  )
}

export function AppDetail({ row, onBack, onChanged }: { row: AppRow; onBack(): void; onChanged(): void }) {
  const { agents, navigate, advancedMode } = useApp()
  const [connecting, setConnecting] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [mcp, setMcp] = useState<McpServerInfo | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const bots = agents.filter((a) => a.kind === 'bot')
  const p = pillOf(row)

  useEffect(() => { if (row.kind === 'mcp') api.mcpServer(row.id).then(setMcp).catch(() => setMcp(null)) }, [row.id, row.kind, row.state])
  useEffect(() => () => clearTimeout(timer.current), [])

  const act = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true); setErr(null)
    try { await fn(); onChanged(); after?.() } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  const disconnect = () => {
    if (!confirming) { setConfirming(true); timer.current = setTimeout(() => setConfirming(false), 6000); return }
    clearTimeout(timer.current)
    void act(() => api.disconnectApp(row.id), row.kind === 'mcp' ? onBack : () => setConfirming(false))
  }
  const what = row.kind === 'mcp' ? `Removes ${row.name} and everything Boathouse saved from it.` : `Signs out of ${row.name} and deletes what Boathouse saved from it (memories, documents).`
  const connected = row.state === 'ready' || row.state === 'needs_review'
  const managed = row.source ?? (row.id.startsWith('pkg:') ? row.id : undefined) // owned by a plugin package

  return (
    <div className="page app-detail">
      <Back onBack={onBack} />
      <div className="page-head">
        <AppIcon icon={row.icon} name={row.name} size={52} />
        <div className="grow">
          <h1 className="page-title">{row.name}</h1>
          <div className="row gap wrap"><span className={`badge ${p.tone}`}>{p.label}</span>{row.account && <span className="hint">{row.account.label}</span>}</div>
          <p className="hint">{row.description}</p>
          {row.engines?.map((e) => (
            <div key={e.slot} className="row gap wrap"><span className="hint">Engine: {e.label}</span>
              {advancedMode && <button type="button" className="btn ghost sm" onClick={() => navigate('settings:plugins')}>Change in Settings › Plugins</button>}
              {row.id === 'memory' && <MemoryMove />}</div>
          ))}
        </div>
        <div className="page-actions">
          {row.kind === 'account' && !connected && (row.hint
            ? <span className="hint">{row.hint}</span>
            : <button className="btn primary" disabled={busy} aria-busy={busy} onClick={() => act(() => signIn(row.id))}>{row.account ? 'Sign in again' : 'Connect'}</button>)}
          {row.kind === 'account' && (connected || !!row.account) && (confirming
            ? <><button className="btn danger primary" disabled={busy} onClick={disconnect}>Confirm disconnect</button><button className="btn" onClick={() => setConfirming(false)}>Cancel</button></>
            : <button className="btn danger" disabled={busy} onClick={disconnect}>Disconnect</button>)}
          {row.kind === 'mcp' && row.connectFirst && row.enabledGlobally && <button className="btn primary" disabled={busy} onClick={() => setConnecting(true)}>Connect</button>}
          {row.kind === 'mcp' && !managed && (confirming
            ? <><button className="btn danger primary" disabled={busy} onClick={disconnect}>Confirm remove</button><button className="btn" onClick={() => setConfirming(false)}>Cancel</button></>
            : <button className="btn danger" disabled={busy} onClick={disconnect}>Remove</button>)}
          {row.kind === 'mcp' && managed && <button className="btn danger" disabled title="Remove the package in Settings">Remove</button>}
        </div>
      </div>
      {managed && (
        <p className="hint">{row.source ? `From the package ${row.source.replace(/^pkg:/, '')}. Remove the package in Settings.` : 'Installed as a plugin package.'}{' '}
          <button type="button" className="btn ghost sm" onClick={() => navigate('settings:plugins')}>Manage in Settings &gt; Plugins</button></p>
      )}
      {!row.enabledGlobally && <p className="hint" role="status">Off in Settings. Turn it on in Settings &gt; Plugins before a Bot can use it.</p>}
      {confirming && <p className="hint" role="status">{what}</p>}
      {row.state === 'needs_connection' && row.account && <p className="hint">Google sign-in expired. Sign in again to keep using it.</p>}
      <ErrorBanner error={row.state === 'error' ? row.error : err} onDismiss={() => setErr(null)} />

      {row.kind === 'mcp' && mcp && (
        <section className="sec" aria-label="Server">
          <h2 className="sec-title">Server</h2>
          <div className="card"><span className="mono pre-wrap">{mcp.url}</span>{mcp.lastConnectedAt && <span className="hint">Last connected {formatRelative(mcp.lastConnectedAt, Date.now())}</span>}</div>
          {row.state === 'needs_review' && mcp.diff && (
            <div className="card app-review" role="group" aria-label="Review changes">
              <strong>This server's tools changed since you approved them</strong>
              <p className="hint">Its tools are turned off until you accept the changes.</p>
              {mcp.diff.added.map((n) => <div key={`a${n}`} className="diff add">+ {n}</div>)}
              {mcp.diff.removed.map((n) => <div key={`r${n}`} className="diff del">- {n}</div>)}
              {mcp.diff.changed.map((n) => <div key={`c${n}`} className="diff chg">~ {n} (description or inputs changed)</div>)}
              <div className="row gap"><button className="btn primary" disabled={busy} onClick={() => act(() => api.connectApp(row.id, { step: 'accept' }))}>Accept</button><button className="btn danger" disabled={busy} onClick={disconnect}>{confirming ? 'Confirm remove' : 'Remove'}</button></div>
            </div>
          )}
        </section>
      )}

      {row.id === 'notify' && <NotifySetup onChanged={onChanged} />}

      <section className="sec" aria-label="Used by">
        <h2 className="sec-title">Used by</h2>
        <ul className="list">
          {bots.map((a) => (
            <li key={a.id}><Avatar agent={a} size="sm" /><span className="grow truncate">{a.name}</span>
              <Switch label={`${a.name} can use ${row.name}`} checked={row.usedBy.includes(a.id)} disabled={row.alwaysOn || busy || (!row.enabledGlobally && !row.usedBy.includes(a.id))} onChange={(v) => act(() => api.setAppAgent(row.id, a.id, v))} /></li>
          ))}
        </ul>
      </section>

      {(() => { const V = appViews[row.id]; return V && (row.state === 'ready' || V.showWhenNotReady) ? <V plugin={row} /> : null })()}

      <section className="sec" aria-label="What it can do">
        <h2 className="sec-title">What it can do</h2>
        {row.tools.length === 0 ? <p className="hint">Nothing yet.</p> : (
          <ul className="list">
            {row.tools.map((t) => (
              <li key={t.name} className="app-tool">
                <div className="grow stack"><span className="row gap"><span className="mono">{t.name}</span>{t.outbound && <span className="badge warn">sends outside</span>}{t.engine && <span className="badge">from {t.engine}</span>}</span>{t.description && <span className="hint app-desc">{t.description}</span>}</div>
                <Segmented label={`${t.name} policy`} value={t.policy} options={POLICIES} onChange={(v) => act(() => api.setToolPolicy(row.id, t.name, v))} />
              </li>
            ))}
          </ul>
        )}
      </section>
      {connecting && <ConnectMcpDialog row={row} onClose={() => setConnecting(false)} onDone={() => { setConnecting(false); onChanged() }} />}
    </div>
  )
}
