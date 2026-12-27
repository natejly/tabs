import { SETTINGS_PATHS, SETTINGS_PAGE_LABELS } from '@boathouse/protocol'
import type { AppRow, ToolPolicy } from '@boathouse/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, errText, type McpServerInfo } from '../../api'
import { useApp } from '../../context'
import { defaultBadge, pillOf } from '../../lib/apps'
import { slotRow } from '../../lib/capabilities'
import { settingsPage } from '../../lib/nav'
import { connectLabels } from '../../plugins/google/accountsLib'
import { formatRelative } from '../../lib/format'
import { skillBlurb } from '../../lib/skillText'
import { ErrorBanner, Sec } from '../../pages/common'
import { Avatar, Segmented, Switch, Button, Tooltip } from '../../ui'
import { Icon } from '../icons'
import { AppIcon } from './AppIcon'
import { ConnectButton } from './ConnectButton'
import { LocalServer } from './LocalServer'
import { appViews, viewsWhenNotReady } from './views'
import { MOVED_APP_VIEWS } from './viewsLib'
import { t } from '../../../../shared/i18n'
import { t as tr } from '../../../../shared/i18n'

/** One line under a Core section. The sandbox is not a plugin: it is part of Core, always available, and has no switch. */
const SECTION_NOTES: Record<string, string> = {
  'Generative UI': 'Interactive cards and PowerPoint decks. Always on.',
  Code: 'Includes the private no-network sandbox that Python and decks run in: always available, no switch.',
  Computers: 'Per-Bot access to a Bot\'s own computer and to this computer. Both stay off until you turn them on for a Bot.',
}

const POLICIES: { value: ToolPolicy; label: string }[] = [{ value: 'allow', get label() { return t('Allow') } }, { value: 'ask', get label() { return t('Ask') } }, { value: 'block', get label() { return t('Block') } }]

/** `from`: the page it goes back to, when that is not Connections. */
export function Back({ onBack, from }: { onBack(): void; from?: string }) {
  return <Button type="button" onClick={onBack} variant="ghost" size="sm" className="back"><span className="chev chev-back"><Icon name="chevron" size={11} /></span> {from ?? t('Connections')}</Button>
}

/** The top of an opened connection or skill: what it is, how it is, and its buttons on the right. */
export function DetailHead({ icon, name, homepage, desc, children, actions }: { icon: string; name: string; homepage?: string; desc?: ReactNode; /** Badges and the account. */ children?: ReactNode; actions: ReactNode }) {
  return (
    <div className="page-head">
      <AppIcon icon={icon} name={name} size={52} homepage={homepage} />
      <div className="grow">
        <h1 className="page-title">{name}</h1>
        {children}
        {desc}
      </div>
      <div className="page-actions">{actions}</div>
    </div>
  )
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
      <Button type="button" onClick={exportAll} size="sm">{t('Export')}</Button>
      <Button type="button" onClick={() => pick.current?.click()} size="sm">{t('Import…')}</Button>
      <input ref={pick} type="file" accept=".jsonl,.txt" hidden onChange={(e) => {
        const f = e.target.files?.[0]
        e.target.value = ''
        if (f) void run(async () => `Imported ${(await api.importMemories(await f.text())).imported}`)
      }} />
      {note !== null && <span className="hint" role="status">{typeof note === 'string' ? note : errText(note)}</span>}
    </>
  )
}

export function AppDetail({ row, onBack, onChanged, extra, autoConnect, reconnect, onOpen, catalog, pill, from }: { from?: string; /** A catalog service's own buttons; they replace Remove. */ catalog?: ReactNode; /** Its state as its card says it. */ pill?: { label: string; tone: string }; row: AppRow; onBack(): void; onChanged(): void; extra?: ReactNode; onOpen?(id: string): void; autoConnect?: boolean; reconnect?: string }) {
  const { agents, navigate, devMode } = useApp()
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [mcp, setMcp] = useState<McpServerInfo | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const bots = agents.filter((a) => a.kind === 'bot')
  const p = pill ?? pillOf(row)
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
  const what = row.kind === 'mcp' ? `Removes ${row.name} and everything Tabs saved from it.` : lbl?.disconnectWhat ?? `Signs out of ${row.name} and deletes what Tabs saved from it (memories, documents).`
  const connected = row.state === 'ready' || row.state === 'needs_review'
  const managed = row.source ?? (row.id.startsWith('pkg:') ? row.id : undefined) // owned by a plugin package
  const moved = MOVED_APP_VIEWS[row.id]
  const hasView = !moved && appViews[row.id] && (row.state === 'ready' || appViews[row.id]!.showWhenNotReady || viewsWhenNotReady.has(row.id))

  const setupHere = hasView && row.connect?.kind === 'open' && row.connect.target === 'app' // it is set up below on this page: its hint would send the owner to where they already are

  return (
    <div className="page app-detail" data-setting={hasView ? `apps.view.${row.id}` : undefined}>
      <Back onBack={onBack} from={from} />
      <DetailHead icon={row.icon} name={row.name} homepage={row.homepage}
        desc={<>
          <p className="hint desc">{row.description}</p>
          {row.engines?.map((e) => (
            <div key={e.slot} className="row gap wrap"><span className="hint">{t('Engine: {label}', { label: e.label })}</span>
              {devMode && <Button type="button" onClick={() => navigate(`settings:advanced#${slotRow(e.slot)}`)} variant="ghost" size="sm">{t('Change in {v0}', { v0: SETTINGS_PAGE_LABELS[settingsPage(`settings:advanced#${slotRow(e.slot)}`)!] })}</Button>}
            </div>
          ))}
        </>}
        actions={<>
          {!catalog && row.connect && row.state === 'needs_connection' && <>{row.hint && !setupHere && <span className="hint">{row.hint}</span>}<ConnectButton row={row} onChanged={onChanged} autoStart={autoConnect} /></>}
          {row.kind === 'account' && (connected || !!row.account) && (confirming
            ? <><Button disabled={busy} onClick={disconnect} variant="danger">{lbl ? `Confirm ${lbl.disconnect.toLowerCase()}` : t('Confirm disconnect')}</Button><Button onClick={() => setConfirming(false)}>{t('Cancel')}</Button></>
            : <Button disabled={busy} onClick={disconnect}>{lbl?.disconnect ?? t('Disconnect')}</Button>)}
          {catalog}
          {!catalog && row.kind === 'mcp' && !managed && (confirming
            ? <><Button disabled={busy} onClick={disconnect} variant="danger">{t('Confirm remove')}</Button><Button onClick={() => setConfirming(false)}>{t('Cancel')}</Button></>
            : <Button disabled={busy} onClick={disconnect}>{t('Remove')}</Button>)}
          {!catalog && row.kind === 'mcp' && managed && <Button disabled tip="Remove the package in Settings">{t('Remove')}</Button>}
        </>}>
        {(p.label || badge || row.account) && <div className="row gap wrap">{p.label && <span className={`badge ${p.tone}`}>{p.label}</span>}{badge && <span className="badge">{badge}</span>}{row.account && <span className="hint">{row.account.label}</span>}</div>}
      </DetailHead>
      {managed && (
        <p className="hint desc">{row.source ? `From the package ${row.source.replace(/^pkg:/, '')}. Remove the package in ${SETTINGS_PATHS.builtIn}.` : t('Installed as a plugin package.')}</p>
      )}
      {!row.enabledGlobally && <p className="hint" role="status">{t('Off for the whole app. Turn it on here before a Bot can use it.')}{' '}
        {(row.app || row.kind !== 'builtin') && <Button type="button" disabled={busy} onClick={() => act(() => api.setPluginEnabled(row.id, true))} size="sm">{t('Turn on')}</Button>}</p>}
      {confirming && <p className="hint" role="status">{what}</p>}
      {row.everyBot && row.state === 'ready' && bots.length > 0 && (() => {
        const without = bots.filter((b) => !row.usedBy.includes(b.id)).map((b) => b.name)
        return <p className="hint" data-testid="app-bots">{without.length ? t('Off for {names}. Change it in that Bot\'s apps list.', { names: without.join(', ') }) : t('Every Bot can use it.')}</p>
      })()}
      <ErrorBanner error={row.state === 'error' ? row.error : err} onDismiss={() => setErr(null)} />

      {row.kind === 'mcp' && mcp && (
        <Sec title={t('Server')}>
          {mcp.stdio ? <LocalServer id={row.id} info={mcp.stdio} onChanged={onChanged} /> : <div className="card"><span className="mono pre-wrap">{mcp.url}</span>{mcp.lastConnectedAt && <span className="hint">{t('Last connected {v0}', { v0: formatRelative(mcp.lastConnectedAt, Date.now()) })}</span>}</div>}
          {mcp.skipped?.length ? <div className="card"><span className="hint">{t('Some tools were skipped or limited:')}</span>{mcp.skipped.map((n) => <div key={n} className="mono pre-wrap">{n}</div>)}</div> : null}
          {row.state === 'needs_review' && mcp.diff && (
            <div className="card app-review" role="group" aria-label={t('Review changes')}>
              <strong>{t('This server\'s tools changed since you approved them')}</strong>
              <p className="hint">{t('Its tools are turned off until you accept the changes.')}</p>
              {mcp.diff.added.map((n) => <div key={`a${n}`} className="diff add">+ {n}</div>)}
              {mcp.diff.removed.map((n) => <div key={`r${n}`} className="diff del">- {n}</div>)}
              {mcp.diff.changed.map((n) => <div key={`c${n}`} className="diff chg">{t('~ {n} (description or inputs changed)', { n })}</div>)}
              <div className="row gap"><Button disabled={busy} onClick={() => act(() => api.connectApp(row.id, { step: 'accept', hash: mcp.pendingHash }))} variant="primary">{t('Accept')}</Button><Button disabled={busy} onClick={disconnect} variant={confirming ? 'danger' : 'secondary'}>{confirming ? t('Confirm remove') : t('Remove')}</Button></div>
            </div>
          )}
        </Sec>
      )}

      {moved && <p className="hint">{t('Its settings are under {label}.', { label: moved.label })} <Button type="button" onClick={() => navigate(`settings:${moved.page}`)} size="sm">{t('Open {label}', { label: moved.label })}</Button></p>}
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
                    <div className="row gap"><button type="button" className="app-card grow row gap" onClick={() => onOpen?.(i.id)}><span className="grow stack"><strong>{i.name}</strong><span className="hint app-desc">{i.description}</span></span>{i.state !== 'ready' && <span className="badge warn">{t('Needs setup')}</span>}{!i.optional && <span className="badge">{t('Always on')}</span>}</button></div>
                    {i.optional && (
                      <details className="core-switches">
                        <summary className="hint">{i.usedBy?.length ? `On for ${i.usedBy.length} of ${bots.length} Bots` : t('Off for every Bot')}{i.defaultOn ? t(' · on for new Bots') : t(' · off for new Bots')}</summary>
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

      <Sec title={t('What it can do')} setting="apps.tools">
        {row.tools.length === 0 ? <p className="hint">{t('Nothing yet.')}</p> : (
          <ul className="list">
            {row.tools.map((t) => (
              <li key={t.name} className="app-tool">
                <div className="grow stack"><span className="row gap"><span className="mono">{t.name}</span>{t.outbound && <span className="badge warn">{tr('sends outside')}</span>}{t.engine && <span className="badge">{tr('from {engine}', { engine: t.engine })}</span>}</span>{t.description && <Tooltip label={t.description} whenCut><span className="hint truncate">{skillBlurb(t.description)}</span></Tooltip>}</div>
                <Segmented label={`${t.name} policy`} value={t.policy} options={POLICIES} onChange={(v) => act(() => api.setToolPolicy(row.id, t.name, v))} />
              </li>
            ))}
          </ul>
        )}
      </Sec>
    </div>
  )
}
