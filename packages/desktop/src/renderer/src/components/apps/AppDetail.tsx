import type { AppRow, ToolPolicy } from '@boathouse/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, errText, type McpServerInfo } from '../../api'
import { useApp } from '../../context'
import { defaultBadge, pillOf } from '../../lib/apps'
import { connectLabels } from '../../plugins/google/accountsLib'
import { formatRelative } from '../../lib/format'
import { ErrorBanner, Sec } from '../../pages/common'
import { Avatar, Segmented, Switch } from '../../ui'
import { Icon } from '../icons'
import { AppIcon } from './AppIcon'
import { ConnectButton } from './ConnectButton'
import { LocalServer } from './LocalServer'
import { appViews, viewsWhenNotReady } from './views'
import { MOVED_APP_VIEWS } from './viewsLib'

/** One line under a Core section. The sandbox is not a plugin: it is part of Core, always available, and has no switch. */
const SECTION_NOTES: Record<string, string> = {
  'Generative UI': 'Interactive cards and PowerPoint decks. Always on.',
  Code: 'Includes the private no-network sandbox that Python and decks run in: always available, no switch.',
  Computers: 'Per-Bot access to a Bot\'s own computer and to this Mac. Both stay off until you turn them on for a Bot.',
}

const POLICIES: { value: ToolPolicy; label: string }[] = [{ value: 'allow', label: 'Allow' }, { value: 'ask', label: 'Ask' }, { value: 'block', label: 'Block' }]

export function Back({ onBack }: { onBack(): void }) {
  return <button type="button" className="btn ghost sm back" onClick={onBack}><span className="chev chev-back"><Icon name="chevron" size={11} /></span> Apps</button>
}

/** Memory export/import: JSON lines, the owner's way to move memories between engines. */
export function MemoryMove() {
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

export function AppDetail({ row, onBack, onChanged, extra, autoConnect, reconnect, onOpen }: { row: AppRow; onBack(): void; onChanged(): void; extra?: ReactNode; onOpen?(id: string): void; autoConnect?: boolean; reconnect?: string }) {
  const { agents, navigate, devMode } = useApp()
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [mcp, setMcp] = useState<McpServerInfo | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const bots = agents.filter((a) => a.kind === 'bot')
  const p = pillOf(row)
  const badge = defaultBadge(row)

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
  const lbl = connectLabels[row.id]
  const what = row.kind === 'mcp' ? `Removes ${row.name} and everything Boathouse saved from it.` : lbl?.disconnectWhat ?? `Signs out of ${row.name} and deletes what Boathouse saved from it (memories, documents).`
  const connected = row.state === 'ready' || row.state === 'needs_review'
  const managed = row.source ?? (row.id.startsWith('pkg:') ? row.id : undefined) // owned by a plugin package
  const moved = MOVED_APP_VIEWS[row.id]
  const hasView = !moved && appViews[row.id] && (row.state === 'ready' || appViews[row.id]!.showWhenNotReady || viewsWhenNotReady.has(row.id))

  return (
    <div className="page app-detail" data-setting={hasView ? `apps.view.${row.id}` : undefined}>
      <Back onBack={onBack} />
      <div className="page-head">
        <AppIcon icon={row.icon} name={row.name} size={52} homepage={row.homepage} />
        <div className="grow">
          <h1 className="page-title">{row.name}</h1>
          <div className="row gap wrap">{p.label && <span className={`badge ${p.tone}`}>{p.label}</span>}{badge && <span className="badge">{badge}</span>}{row.account && <span className="hint">{row.account.label}</span>}</div>
          <p className="hint desc">{row.description}</p>
          {row.engines?.map((e) => (
            <div key={e.slot} className="row gap wrap"><span className="hint">Engine: {e.label}</span>
              {devMode && <button type="button" className="btn ghost sm" onClick={() => navigate('settings:advanced/engines')}>Change in Settings › Engines &amp; plugins</button>}
            </div>
          ))}
        </div>
        <div className="page-actions">
          {row.connect && row.state === 'needs_connection' && <>{row.hint && <span className="hint">{row.hint}</span>}<ConnectButton row={row} onChanged={onChanged} autoStart={autoConnect} /></>}
          {row.kind === 'account' && (connected || !!row.account) && (confirming
            ? <><button className="btn danger primary" disabled={busy} onClick={disconnect}>{lbl ? `Confirm ${lbl.disconnect.toLowerCase()}` : 'Confirm disconnect'}</button><button className="btn" onClick={() => setConfirming(false)}>Cancel</button></>
            : <button className="btn danger" disabled={busy} onClick={disconnect}>{lbl?.disconnect ?? 'Disconnect'}</button>)}
          {row.kind === 'mcp' && !managed && (confirming
            ? <><button className="btn danger primary" disabled={busy} onClick={disconnect}>Confirm remove</button><button className="btn" onClick={() => setConfirming(false)}>Cancel</button></>
            : <button className="btn danger" disabled={busy} onClick={disconnect}>Remove</button>)}
          {row.kind === 'mcp' && managed && <button className="btn danger" disabled title="Remove the package in Settings">Remove</button>}
        </div>
      </div>
      {managed && (
        <p className="hint desc">{row.source ? `From the package ${row.source.replace(/^pkg:/, '')}. Remove the package under Settings > Connections > Plugins.` : 'Installed as a plugin package.'}</p>
      )}
      {!row.enabledGlobally && <p className="hint" role="status">Off for the whole app. Turn it on here before a Bot can use it.{' '}
        {(row.app || row.kind !== 'builtin') && <button type="button" className="btn sm" disabled={busy} onClick={() => act(() => api.setPluginEnabled(row.id, true))}>Turn on</button>}</p>}
      {confirming && <p className="hint" role="status">{what}</p>}
      {row.state === 'needs_connection' && row.account && <p className="hint">Google sign-in expired. Sign in again to keep using it.</p>}
      <ErrorBanner error={row.state === 'error' ? row.error : err} onDismiss={() => setErr(null)} />

      {row.kind === 'mcp' && mcp && (
        <Sec title="Server">
          {mcp.stdio ? <LocalServer id={row.id} info={mcp.stdio} onChanged={onChanged} /> : <div className="card"><span className="mono pre-wrap">{mcp.url}</span>{mcp.lastConnectedAt && <span className="hint">Last connected {formatRelative(mcp.lastConnectedAt, Date.now())}</span>}</div>}
          {mcp.skipped?.length ? <div className="card"><span className="hint">Some tools were skipped because their schema is invalid:</span>{mcp.skipped.map((n) => <div key={n} className="mono pre-wrap">{n}</div>)}</div> : null}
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
        </Sec>
      )}

      {moved && <p className="hint">Its settings are under {moved.label}. <button type="button" className="btn sm" onClick={() => navigate(`settings:${moved.page}`)}>Open {moved.label}</button></p>}
      {hasView && (() => { const V = appViews[row.id]!; return <V plugin={row} onChanged={onChanged} reconnect={reconnect} /> })()}

      {extra}

      {row.includes?.length ? (
        <>
          {[...new Set(row.includes.map((i) => i.section))].map((section) => (
            <Sec key={section} title={section}>
              {SECTION_NOTES[section] && <p className="hint desc">{SECTION_NOTES[section]}</p>}
              <ul className="list">
                {row.includes!.filter((i) => i.section === section).map((i) => (
                  <li key={i.id} className="interactive stack">
                    <div className="row gap"><button type="button" className="app-card grow row gap" onClick={() => onOpen?.(i.id)}><span className="grow stack"><strong>{i.name}</strong><span className="hint app-desc">{i.description}</span></span>{i.state !== 'ready' && <span className="badge warn">Needs setup</span>}{!i.optional && <span className="badge">Always on</span>}</button></div>
                    {i.optional && (
                      <details className="core-switches">
                        <summary className="hint">{i.usedBy?.length ? `On for ${i.usedBy.length} of ${bots.length} Bots` : 'Off for every Bot'}{i.defaultOn ? ' · on for new Bots' : ' · off for new Bots'}</summary>
                        <ul className="list">{bots.map((a) => (
                          <li key={a.id}><Avatar agent={a} size="sm" /><span className="grow truncate">{a.name}</span>
                            <Switch label={`${a.name} can use ${i.name}`} checked={!!i.usedBy?.includes(a.id)} disabled={busy || (i.enabledGlobally === false && !i.usedBy?.includes(a.id))} onChange={(v) => act(() => api.setAppAgent(i.id, a.id, v))} /></li>
                        ))}</ul>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            </Sec>
          ))}
        </>
      ) : null}

      <Sec title="Used by" setting="apps.used-by">
        {row.alwaysOn ? <p className="hint">{row.partOfCore ? `Part of Core${row.coreSection ? ` (${row.coreSection})` : ''}. On for every Bot.` : 'On for every Bot.'}</p> : <ul className="list">
          {bots.map((a) => (
            <li key={a.id}><Avatar agent={a} size="sm" /><span className="grow truncate">{a.name}</span>
              <Switch label={`${a.name} can use ${row.name}`} checked={row.usedBy.includes(a.id)} disabled={busy || (!row.enabledGlobally && !row.usedBy.includes(a.id))} onChange={(v) => act(() => api.setAppAgent(row.id, a.id, v))} /></li>
          ))}
        </ul>}
      </Sec>

      <Sec title="What it can do" setting="apps.tools">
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
      </Sec>
    </div>
  )
}
