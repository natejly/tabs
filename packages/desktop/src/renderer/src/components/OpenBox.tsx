import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { OwnerSite } from '@boathouse/protocol'
import { api } from '../api'
import { useApp } from '../context'
import { on } from '../lib/bus'
import { suffixOf } from '../lib/addrSuggest'
import { panelItemOf } from '../lib/library'
import { boxModel, pagesOf, type BoxAct, type BoxRow, type LibFile } from '../lib/openBox'
import { openItem, stageDispatch, useStage } from '../lib/stage'
import { navigateWeb, newWebTab, webUrlOf } from '../lib/webTab'
import { webTarget } from '../../../shared/webUrl'
import { Favicon } from './Favicon'
import { Icon, type IconName } from './icons'
import './stage.css'

const ICON: Record<string, IconName> = { new: 'globe', file: 'file', lib: 'library' }
type Mode = 'open' | 'beside' | 'background'

/**
 * The Open box (⌘T): one focused field for a web address, a search or a file name; New browser page, Open a file and From Library under it;
 * your imported Chrome favorites and recent pages (nothing there until something is imported); inline completion from history.
 * Rows and ranking: lib/openBox.ts. ⌘N and ⌘F keep the Omnibox search.
 */
export function OpenBox() {
  const { agents, selected, selectedCrew, navigate, settings } = useApp()
  const st = useStage()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [comp, setComp] = useState('')
  const [idx, setIdx] = useState(0)
  const [fileMode, setFileMode] = useState(false)
  const [home, setHome] = useState<{ favorites: OwnerSite[]; recent: OwnerSite[] }>({ favorites: [], recent: [] })
  const [sites, setSites] = useState<{ q: string; rows: OwnerSite[] }>({ q: '', rows: [] })
  const [files, setFiles] = useState<LibFile[]>([])
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  // From a page's address (click or ⌘L) the box starts on that address and loads what is picked into that page; ⌘T starts empty.
  const [target, setTarget] = useState<{ id: string; url: string } | null>(null)
  useEffect(() => on('open-box', (d) => {
    const t = d as { navigate?: string; url?: string } | undefined
    setTarget(t?.navigate ? { id: t.navigate, url: t.url ?? '' } : null)
    setOpen((o) => (t?.navigate ? true : !o))
  }), [])
  // Pages and files belong to a Bot: the open chat's, or a crew's first member.
  const owner = selected ?? agents.find((a) => selectedCrew?.memberIds.includes(a.id)) ?? agents.find((a) => a.isMain) ?? agents[0]
  useEffect(() => {
    if (!open) return
    setText(target?.url ?? ''); setComp(''); setIdx(0); setFileMode(false); setSites({ q: '', rows: [] })
    const prev = document.activeElement as HTMLElement | null
    input.current?.focus()
    setTimeout(() => input.current?.select(), 0) // the address is selected: typing replaces it
    let dead = false
    // Favorites are the bookmarks bar (main); recent pages come from history. Nothing imported (or no desktop bridge): both stay empty.
    const o = window.desktop.chromeOwner
    void Promise.all([o?.favorites?.().catch(() => []) ?? [], o?.home?.().catch(() => null) ?? null]).then(([favs, h]) => { if (!dead) setHome({ favorites: favs.length ? favs : (h?.favorites ?? []), recent: h?.recent ?? [] }) })
    api.library({ limit: 200 }).then((p) => {
      if (!dead) setFiles(p.items.flatMap((i): LibFile[] => { const item = panelItemOf(i); return item && item.type !== 'attachment' ? [{ item, botId: i.agentId ?? owner?.id ?? '', updatedAt: i.updatedAt ?? 0 }] : [] }))
    }).catch(() => {})
    return () => { dead = true; const cur = document.activeElement; if (!cur || cur === document.body || !cur.isConnected) prev?.focus?.() }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const suggestFor = (v: string, deleting: boolean) => {
    const o = window.desktop.chromeOwner
    if (!v.trim() || !o) { setSites({ q: v, rows: [] }); return }
    void o.suggest(v).then((r) => {
      setSites({ q: v, rows: r.rows })
      if (!deleting && input.current?.value === v) setComp(suffixOf(v, r.inline)) // only while the field still holds what was asked about
    }).catch(() => {})
  }
  const pages = useMemo(() => pagesOf(st.items, webUrlOf), [st.items])
  const model = useMemo(() => boxModel(text, { sites: sites.q === text ? sites.rows : [], home, pages, files, engine: settings.searchEngine, fileMode }), [text, sites, home, pages, files, settings.searchEngine, fileMode])
  const { all } = model
  useEffect(() => setIdx(0), [text, fileMode])
  useEffect(() => { document.getElementById(`${listId}-${idx}`)?.scrollIntoView({ block: 'nearest' }) }, [idx, listId])
  // Inline completion is selected text after the caret.
  useEffect(() => { const el = input.current; if (comp && el && el.value === text + comp) el.setSelectionRange(text.length, text.length + comp.length) }, [comp, text])
  if (!open) return null

  const close = () => setOpen(false)
  const run = (act: BoxAct, mode: Mode) => {
    const side = mode === 'beside' ? { beside: true } : mode === 'background' ? { focus: false } : {}
    const bot = owner?.id
    if (act.do === 'files') { setFileMode(true); setText(''); setComp(''); input.current?.focus(); return }
    if (act.do === 'library') { close(); return navigate('library') }
    close()
    if (act.do === 'switch') return void stageDispatch({ t: 'focus', id: act.id })
    if (act.do === 'item') return openItem(act.item, side)
    if (target && act.url && mode === 'open' && navigateWeb(target.id, act.url)) return void stageDispatch({ t: 'focus', id: target.id }) // the address bar: this page goes there
    if (bot) openItem(newWebTab(bot, act.url), side)
  }
  const pick = (r: BoxRow | undefined, mode: Mode) => {
    if (!r) return
    // The completed address is what Enter goes to, like Chrome.
    if (r.id === 'go' && comp) { const t = webTarget(text + comp, settings.searchEngine); if (t) return run({ do: 'web', url: t.url }, mode) }
    run(r.act, mode)
  }
  const type = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value
    setText(v); setComp(''); suggestFor(v, /^delete/.test((e.nativeEvent as InputEvent).inputType ?? ''))
  }
  const onKey = (e: React.KeyboardEvent) => {
    const n = all.length
    if (e.key === 'Tab') { e.preventDefault(); input.current?.focus(); return } // the field is the only stop: focus never leaves the box for the window behind it
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (fileMode) { setFileMode(false); input.current?.focus() } else close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setComp(''); setIdx((i) => (n ? (i + 1) % n : 0)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setComp(''); setIdx((i) => (n ? (i - 1 + n) % n : 0)) }
    else if ((e.key === 'ArrowRight' || e.key === 'End') && comp) { e.preventDefault(); const v = text + comp; setText(v); setComp(''); suggestFor(v, true) }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); pick(all[idx], e.shiftKey ? 'beside' : e.altKey ? 'background' : 'open') }
  }
  const row = (r: BoxRow) => {
    const i = all.indexOf(r), on = i === idx
    return (
      <li key={r.id} id={`${listId}-${i}`} role="option" aria-selected={on} className={`ob-row${on ? ' sel' : ''}`} onMouseMove={() => setIdx(i)} onClick={(e) => pick(r, e.shiftKey ? 'beside' : e.altKey ? 'background' : 'open')}>
        <span className="ob-ico">{r.group === 'Open' && ICON[r.id] ? <Icon name={ICON[r.id]!} size={16} /> : r.group === 'Files' ? <Icon name="file" size={16} /> : r.id === 'go' && !r.url ? <Icon name="search" size={16} /> : <Favicon url={r.url} size={16} />}</span>
        <span className="ob-text"><span className="truncate">{r.label}</span>{r.sub && <span className="ob-sub truncate">{r.sub}</span>}</span>
        {on && <kbd className="kbd">↵</kbd>}
      </li>
    )
  }
  const typed = !!text.trim()
  const empty = !typed && !fileMode
  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="palette ob" role="dialog" aria-modal="true" aria-label="Open" onKeyDown={onKey}>
        <div className="palette-input">
          <Icon name={fileMode ? 'file' : 'search'} />
          <input ref={input} value={text + comp} onChange={type} onFocus={(e) => e.currentTarget.select?.()} placeholder={fileMode ? 'Type a file name' : 'Type a web address, search, or a file name'} aria-label="Open" role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={all.length ? `${listId}-${idx}` : undefined} aria-autocomplete="both" autoComplete="off" spellCheck={false} />
          <kbd className="kbd">esc</kbd>
        </div>
        <ul id={listId} className="palette-list ob-list" role="listbox" aria-label="Choices">
          {empty && model.actions.map(row)}
          {empty && model.favorites.length > 0 && (
            <li role="presentation" className="ob-favs" aria-label="Favorites">
              {model.favorites.map((r) => {
                const i = all.indexOf(r)
                return <button key={r.id} id={`${listId}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={i === idx} className={`ob-fav${i === idx ? ' sel' : ''}`} title={r.sub} onMouseMove={() => setIdx(i)} onClick={(e) => pick(r, e.shiftKey ? 'beside' : 'open')}><Favicon url={r.url} size={20} /><span className="truncate">{r.label}</span></button>
              })}
            </li>
          )}
          {empty && model.recent.length > 0 && <li role="presentation" className="ob-head">Recent pages</li>}
          {empty && model.recent.map(row)}
          {!empty && model.results.map(row)}
          {!empty && !model.results.length && <li className="palette-none" role="presentation">{fileMode ? 'No files.' : 'Nothing matches.'}</li>}
        </ul>
        <div className="omni-foot">
          <span><kbd className="kbd">↵</kbd> open</span><span><kbd className="kbd">⇧↵</kbd> beside</span><span><kbd className="kbd">⌥↵</kbd> background</span>
        </div>
      </div>
    </div>
  )
}
