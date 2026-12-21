import type { Agent } from '@boathouse/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, errText } from '../../api'
import { useAppOptional } from '../../context'
import { formatRelative } from '../../lib/format'
import { renameKeepingExt } from '../../lib/fileActions'
import { clockText } from '../../lib/canvasLive'
import { canPopOut } from '../../lib/popout'
import type { PanelItem } from '../../lib/panel'
import { headerPlan, showVersionChip, type ViewerKind } from '../../lib/viewerHeader'
import { ContextMenu, Segmented, Tip, useNow, type MenuItem, Button } from '../../ui'
import { BotCrewmate } from '../crewmate/BotCrewmate'
import { FileMenu, type FileAction, type FileRef } from '../FileMenu'
import { Icon } from '../icons'
import { usePopOut } from '../PopOutButton'
import { t } from '../../../../shared/i18n'

/** What the host (side tab, pane, Library, pop-out window, browser overlay) adds around any viewer. */
export interface ViewerHost {
  /** The X. Absent in a pop-out window, where the window's own close does the job. */
  onClose?(): void
  /** Expand (fill the main panel) / Restore. Absent where the viewer already fills its host. */
  expanded?: boolean
  onExpand?(): void
  /** Pop-out window: Dock instead of Pop out. */
  actions?: ReactNode
  /** Already the browser's in-place fullscreen: nothing more to pop out to. */
  noPopOut?: boolean
  /** Shown in a Stage tab, which already has the title, the × and full screen: the header drops the name, Close and Expand and folds every action into one More menu. */
  inTab?: boolean
}

export interface VersionRow { version: number; createdAt: number; author?: string; label?: string; by?: string }

let allBots: Promise<Agent[]> | undefined
/** The Bot that made a file. In a pop-out window the app context has no Bots, so ask the server once. */
export function useSourceBot(agentId?: string): Agent | undefined {
  const app = useAppOptional()
  const [fetched, setFetched] = useState<Agent[]>([])
  const have = app?.agents.length
  useEffect(() => {
    if (have || !agentId) return
    let dead = false
    void (allBots ??= api.agents()).then((a) => { if (!dead) setFetched(a) }).catch(() => { allBots = undefined })
    return () => { dead = true }
  }, [have, agentId])
  if (!agentId) return undefined
  return (app?.agents.length ? app.agents : fetched).find((a) => a.id === agentId)
}

const who = (v: VersionRow, bot?: string) => (v.author === 'owner' ? (v.label === 'manual' ? 'You · manual edit' : v.label === 'restore' ? 'You · restored' : 'You') : v.author === 'agent' || v.author === 'bot' ? (v.by ?? bot ?? 'The Bot') : (v.author ?? 'Unknown'))

function VersionMenu({ at, version, bot, load, onRestore, onReview, onClose }: { at: { x: number; y: number }; version: number; bot?: string; load(): Promise<VersionRow[]>; onRestore(v: number): Promise<void>; onReview?(): void; onClose(): void }) {
  const [rows, setRows] = useState<VersionRow[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const now = useNow(60_000, true)
  useEffect(() => {
    if (!at) return
    setErr(null)
    load().then(setRows).catch((e) => setErr(errText(e)))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const items: MenuItem[] = err ? [{ label: err, onSelect() {} }]
    : rows === null ? [{ label: t('Loading history…'), onSelect() {} }]
    : [...rows.map((v): MenuItem => v.version === version
      ? { label: `v${v.version} · ${who(v, bot)} · ${formatRelative(v.createdAt, now)} · Current`, checked: true, onSelect() {} }
      : { label: `Restore v${v.version} · ${who(v, bot)} · ${formatRelative(v.createdAt, now)}`, onSelect: () => void onRestore(v.version).catch((e) => setErr(errText(e))) }),
      ...(onReview ? ['sep' as const, { label: t('Review changes'), icon: 'activity' as const, onSelect: onReview }] : [])]
  return <ContextMenu x={at.x} y={at.y} items={items} onClose={onClose} />
}

function VersionChip({ version, bot, load, onRestore, onReview }: { version: number; bot?: string; load(): Promise<VersionRow[]>; onRestore(v: number): Promise<void>; onReview?(): void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  return (
    <>
      <Tip label={t('Version history')}><Button ref={btn} type="button" aria-label={`Version history, version ${version}`} aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: r.left, y: r.bottom + 4 }) }} variant="ghost" size="sm" className="vh-ver tnum">v{version}<span className="vh-caret" aria-hidden="true"><Icon name="chevron" size={10} /></span></Button></Tip>
      {at && <VersionMenu at={at} version={version} bot={bot} load={load} onRestore={onRestore} onReview={onReview} onClose={() => { setAt(null); btn.current?.focus() }} />}
    </>
  )
}

/** The file name: a quiet input where renaming exists, plain text elsewhere. Enter or leaving commits, Esc reverts. */
function Name({ title, onRename }: { title: string; onRename?(name: string): Promise<void> }) {
  const [v, setV] = useState(title)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => setV(title), [title])
  if (!onRename) return <strong className="viewer-title vh-name truncate" title={title}>{title}</strong>
  const commit = () => {
    if (v === title) return
    if (!v.trim()) return setV(title)
    onRename(v).then(() => setErr(null)).catch((e) => { setErr(errText(e)); setV(title) })
  }
  return (
    <span className="vh-name-wrap">
      <input className="viewer-title vh-name vh-name-input" aria-label={t('File name')} title={err ?? title} aria-invalid={!!err} value={v} spellCheck={false}
        onChange={(e) => setV(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') { e.stopPropagation(); setV(title); e.currentTarget.blur() } }} />
      {err && <span className="error-text vh-name-err" role="alert">{err}</span>}
    </span>
  )
}

export interface ViewerHeaderProps extends ViewerHost {
  item: PanelItem
  kind: ViewerKind
  title: string
  /** Rename in place: files and canvases. */
  renameable?: boolean
  /** The creating Bot, when the file has one, and when it was last written. */
  agentId?: string
  at?: number
  version?: number
  /** History for the chip: list, restore, and an optional deeper review. */
  history?: { load(): Promise<VersionRow[]>; restore(v: number): Promise<void>; review?(): void }
  editing?: boolean
  onEditing?(editing: boolean): void
  /** Markdown: one Preview | Source control replaces View | Edit (the file is always in an editor). */
  editorMode?: { value: 'preview' | 'source'; onChange(v: 'preview' | 'source'): void }
  /** The kind slot's host element: viewers portal their autosave state or page pager into it. */
  slot?(el: HTMLElement | null): void
  /** The viewer's own share/export items (Download, Copy, Save), listed first. */
  menuItems?: MenuItem[]
  /** Files, canvases and docs get the shared file actions (rename, move, export, trash) in the same menu. */
  fileRef?: FileRef
  hideFileActions?: FileAction[]
  onChanged?(): void
  onRenamed?(name: string): void
  /** Canvas only: a routine keeps it current / has paused; appended to the meta line in a Stage tab. */
  live?: { linked: boolean; paused: boolean }
  /** Thin variant for viewers that start at the very top edge (canvas bleed). */
  className?: string
}

/** The one header every viewer kind wears: kind glyph, name, creating Bot, version chip, kind slot, View|Edit, Share, Expand, Pop out, Close. */
export function ViewerHeader(p: ViewerHeaderProps) {
  const plan = headerPlan(p.kind, !!p.editing)
  const bot = useSourceBot(p.agentId)
  const now = useNow(60_000)
  const pop = usePopOut(p.item)
  const popOk = canPopOut(p.item.type) && !p.actions && !p.noPopOut
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const plain = p.menuItems ?? []
  const [histAt, setHistAt] = useState<{ x: number; y: number } | null>(null)
  const head = useRef<HTMLElement>(null)
  const tab = !!p.inTab
  const hist: MenuItem[] = tab && p.history && showVersionChip(p.version)
    ? [{ label: t('Version history'), icon: 'activity', onSelect: () => { const r = head.current?.getBoundingClientRect(); setHistAt({ x: Math.max(8, (r?.right ?? 300) - 260), y: (r?.bottom ?? 40) + 4 }) } }] : []
  const rename = p.renameable && p.fileRef && p.fileRef.type !== 'doc'
    ? async (typed: string) => {
      const f = p.fileRef!
      const name = f.type === 'file' ? renameKeepingExt(f.name, typed) : typed.trim()
      if (!name) throw new Error('Enter a name without slashes.')
      await (f.type === 'file' ? api.renameFile(f.id, name) : api.renameCanvas(f.id, name))
      p.onRenamed?.(name)
    }
    : undefined
  const meta = [bot && `from ${bot.name}`, p.at && `updated ${clockText(p.at, now)}`, p.live?.paused && 'paused'].filter(Boolean).join(' · ')
  const histView = histAt && p.history && showVersionChip(p.version) ? <VersionMenu at={histAt} version={p.version} bot={bot?.name} load={p.history.load} onRestore={p.history.restore} onReview={p.history.review} onClose={() => setHistAt(null)} /> : null
  if (tab) {
    const own: MenuItem[] = [...plain, ...hist]
    const popItem: MenuItem[] = popOk ? [{ label: t('Pop out'), icon: 'panel', onSelect: pop.run }] : []
    const solo = [...own, ...(own.length && popItem.length ? ['sep' as const] : []), ...popItem]
    return (
      <header ref={head} className={`viewer-head vh vh-tab${p.className ? ` ${p.className}` : ''}`}>
        <div className="vh-id">{meta && <span className="vh-from-text hint truncate" title={meta}>{p.live?.linked && <span className="live-dot" aria-hidden="true" />}{meta}</span>}</div>
        <div className="vh-act">
          <span className="viewer-slot vh-slot" ref={p.slot} />
          {plan.toggle && p.onEditing && (p.editorMode
            ? <span className="vh-mode"><Segmented label={t('Preview or source')} value={p.editorMode.value} options={[{ value: 'preview', label: t('Preview') }, { value: 'source', label: t('Source') }]} onChange={(v) => p.editorMode!.onChange(v as 'preview' | 'source')} /></span>
            : <Segmented label={t('View or edit')} value={p.editing ? 'edit' : 'view'} options={[{ value: 'view', label: t('View') }, { value: 'edit', label: t('Edit') }]} onChange={(v) => p.onEditing!(v === 'edit')} />)}
          {p.fileRef
            ? <FileMenu f={p.fileRef} trigger="viewer" extra={own.length ? () => own : undefined} hide={['open', 'history', ...(popOk ? [] : ['popout' as const]), ...(p.hideFileActions ?? [])]} onChanged={p.onChanged} onRenamed={p.onRenamed} onDeleted={p.onClose} />
            : solo.length > 0 && <>
              <Tip label={t('More')}><Button type="button" aria-label={t('More')} aria-haspopup="menu" aria-expanded={!!menuAt} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenuAt(menuAt ? null : { x: Math.max(8, r.right - 200), y: r.bottom + 4 }) }} variant="ghost" size="sm" className="icon"><Icon name="moreH" size={14} /></Button></Tip>
              {menuAt && <ContextMenu x={menuAt.x} y={menuAt.y} items={solo} onClose={() => setMenuAt(null)} />}
            </>}
        </div>
        {histView}
        {pop.view}
      </header>
    )
  }
  return (
    <header className={`viewer-head vh${p.className ? ` ${p.className}` : ''}`}>
      <div className="vh-id">
        <span className="vh-glyph" aria-hidden="true"><Icon name={plan.glyph} size={15} /></span>
        <Name title={p.title} onRename={rename} />
        {bot && (
          <span className="vh-from" title={`From ${bot.name}${p.at ? ` · ${formatRelative(p.at, now)}` : ''}`}>
            <BotCrewmate agent={bot} size={20} still label={bot.name} />
            <span className="vh-from-text hint">{t('from {name}{v1}', { name: bot.name, v1: p.at ? ` · ${formatRelative(p.at, now)}` : '' })}</span>
          </span>
        )}
        {p.history && showVersionChip(p.version) && <VersionChip version={p.version} bot={bot?.name} load={p.history.load} onRestore={p.history.restore} onReview={p.history.review} />}
      </div>
      <div className="vh-act">
        <span className="viewer-slot vh-slot" ref={p.slot} />
        {plan.toggle && p.onEditing && (p.editorMode
            ? <span className="vh-mode"><Segmented label={t('Preview or source')} value={p.editorMode.value} options={[{ value: 'preview', label: t('Preview') }, { value: 'source', label: t('Source') }]} onChange={(v) => p.editorMode!.onChange(v as 'preview' | 'source')} /></span>
            : <Segmented label={t('View or edit')} value={p.editing ? 'edit' : 'view'} options={[{ value: 'view', label: t('View') }, { value: 'edit', label: t('Edit') }]} onChange={(v) => p.onEditing!(v === 'edit')} />)}
        {p.fileRef
          ? <FileMenu f={p.fileRef} trigger="share" extra={plain.length ? () => plain : undefined} hide={['open', 'popout', 'history', ...(p.hideFileActions ?? [])]} onChanged={p.onChanged} onRenamed={p.onRenamed} onDeleted={p.onClose} />
          : plain.length > 0 && <>
            <Tip label={t('Share and export')}><Button type="button" aria-label={t('Share')} aria-haspopup="menu" aria-expanded={!!menuAt} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenuAt(menuAt ? null : { x: r.right - 190, y: r.bottom + 4 }) }} variant="ghost" size="sm" className="vh-share"><Icon name="share" size={14} /><span className="vh-share-label">{t('Share')}</span></Button></Tip>
            {menuAt && <ContextMenu x={menuAt.x} y={menuAt.y} items={plain} onClose={() => setMenuAt(null)} />}
          </>}
        {p.onExpand && <Tip label={p.expanded ? t('Restore') : t('Expand')}><Button type="button" aria-label={p.expanded ? t('Restore') : t('Expand')} aria-pressed={!!p.expanded} onClick={p.onExpand} variant="ghost" size="sm" className="icon"><Icon name="expand" size={14} /></Button></Tip>}
        {popOk && <Tip label={t('Pop out')}><Button type="button" aria-label={t('Pop out')} onClick={() => pop.run()} variant="ghost" size="sm" className="icon"><Icon name="popout" size={14} /></Button></Tip>}
        {p.actions}
        {p.onClose && <Tip label={t('Close')}><Button type="button" aria-label={t('Close')} onClick={p.onClose} variant="ghost" size="sm" className="icon"><Icon name="x" size={14} /></Button></Tip>}
      </div>
      {pop.view}
    </header>
  )
}

/** Esc closes a viewer that is not expanded (the overlay handles its own Esc), unless an editor, field or menu wants the key. Put on the viewer's root. */
export const escClose = (h: Pick<ViewerHost, 'onClose' | 'expanded'>) => (e: React.KeyboardEvent) => {
  if (e.key !== 'Escape' || e.defaultPrevented || !h.onClose || h.expanded) return
  if ((e.target as Element).closest('.cm-editor, textarea, input, select, [role="menu"], [data-md-editor]')) return
  e.preventDefault(); h.onClose()
}
