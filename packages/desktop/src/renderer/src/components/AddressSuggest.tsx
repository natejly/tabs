import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { OwnerSite, SearchEngineId } from '@boathouse/protocol'
import { useApp } from '../context'
import { newestAsk } from '../lib/addrSuggest'
import { keywordOf } from '../../../shared/webUrl'
import { useBookmarks } from '../lib/bookmarks'
import { matchOwn, sameKey } from '../../../shared/bookmarks'
import { addrKey, buildOmni, dotCom, matchSplit, omniOpen, type OmniOpen, type OmniRow } from '../lib/omniSuggest'
import { pagesOf } from '../lib/openBox'
import { openPinned } from '../lib/pinnedActions'
import { pinOfItem, usePinnedSites } from '../lib/pinnedSites'
import { stageDispatch, useStage } from '../lib/stage'
import { webUrlOf } from '../lib/webTab'
import { Favicon } from './Favicon'
import { Icon } from './icons'
import { Button } from '../ui'
import { t } from '../../../shared/i18n'

/**
 * The web tab's address field as Chrome's omnibox: focusing it lists where the owner is likely to go (open tabs, pinned sites, most visited, recent), typing
 * narrows that to tabs, pinned sites, history and bookmarks plus a search, and completes the top match inline (the completed part is selected: Backspace drops it,
 * Tab or the right arrow keeps it, Enter goes there). Up and Down walk the rows and show each one's address in the field, Esc puts the page's own address back and leaves the field,
 * Shift+Delete forgets a history row. History and bookmarks are the owner's (main/chromeOwner.ts): `enabled` is false for a page a Bot drives, which never sees them.
 */
export function useAddressSuggest(o: {
  enabled: boolean
  text: string
  setText(v: string): void
  /** The page on show. */
  url: string
  /** This toolbar's own Stage item id (left out of "Switch to tab"). */
  tabId: string
  engine?: SearchEngineId
  input: RefObject<HTMLInputElement>
  /** Ask the engine for suggestions as the owner types (Settings > Search suggestions). */
  suggest?: boolean
  /** Navigate to an address or search: this tab (`same`), a new foreground or background tab, or a new window. */
  go(url: string, open?: OmniOpen): void
}) {
  const { setView, view } = useApp()
  const st = useStage()
  const pins = usePinnedSites()
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState(false)
  const [noInline, setNoInline] = useState(false)
  const [sel, setSel] = useState(-1)
  const [home, setHome] = useState<{ top: OwnerSite[]; recent: OwnerSite[] }>({ top: [], recent: [] })
  const [sites, setSites] = useState<{ q: string; rows: OwnerSite[] }>({ q: '', rows: [] })
  const [asked, setAsked] = useState<{ q: string; rows: string[] }>({ q: '', rows: [] })
  const [kw, setKw] = useState<{ label: string; url: string } | null>(null) // keyword search mode: "Search Wikipedia" chip, the field holds only the query
  const [act, setAct] = useState(false) // Tab moved to the selected row's action chip (Enter takes it)
  const [gone, setGone] = useState<Set<string>>(() => new Set())
  const ask = useRef(newestAsk()).current
  const owner = () => (o.enabled ? window.desktop.chromeOwner : undefined)

  const mine = useBookmarks().items
  const tabs = useMemo(() => pagesOf(st.items, webUrlOf).filter((p) => p.kind === 'web' && p.tabId !== o.tabId && !pinOfItem(p.tabId)).map((p) => ({ id: p.tabId, title: p.title, url: p.url })), [st.items, o.tabId])
  const here = pinOfItem(o.tabId)
  const omni = useMemo(() => {
    if (!o.enabled) return { rows: [] as OmniRow[] }
    if (kw) return { rows: o.text.trim() ? [{ id: 'kw', kind: 'search' as const, label: o.text.trim(), sub: `${kw.label} Search`, url: kw.url + encodeURIComponent(o.text.trim()) }] : [] }
    const hide = <T extends OwnerSite>(l: T[]) => l.filter((s) => !gone.has(addrKey(s.url)))
    const own = hide(matchOwn(mine, o.text.trim())) // the owner's own bookmarks, ahead of imported ones
    const r = buildOmni({ text: o.text, page: o.url, tabs, pins: pins.filter((p) => p.id !== here?.id), sites: [...own, ...(sites.q === o.text ? hide(sites.rows) : []).filter((r) => !own.some((m) => sameKey(m.url) === sameKey(r.url)))], suggestions: asked.q === o.text ? asked.rows : [], top: hide(home.top), recent: hide(home.recent), ...(o.engine ? { engine: o.engine } : {}) })
    return r
  }, [o.enabled, o.text, o.url, o.engine, tabs, pins, here?.id, sites, asked, home, gone, kw, mine])
  const rows = omni.rows
  const comp = typed && !noInline && sel <= 0 && omni.inline && omni.inline.length > o.text.length ? omni.inline.slice(o.text.length) : ''
  const top = typed ? 0 : -1 // the row Enter takes when nothing was moved to
  const row = sel >= 0 ? rows[sel] : undefined
  const preview = row && sel > top && row.kind !== 'search' && row.kind !== 'go' ? (row.kind === 'suggest' ? row.label : row.url) : undefined
  const value = preview ?? o.text + comp
  const shown = open && o.enabled && rows.length > 0

  useEffect(() => { setAct(false) }, [sel, o.text])
  useEffect(() => { setSel(typed ? 0 : -1) }, [o.text, typed]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // the completed part stays selected
    const el = o.input.current
    if (comp && el && el.value === o.text + comp && document.activeElement === el) el.setSelectionRange(o.text.length, o.text.length + comp.length)
  }, [comp, o.text]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { document.getElementById(`${listId}-${sel}`)?.scrollIntoView({ block: 'nearest' }) }, [sel, listId])

  const lookup = (v: string) => {
    const c = ask() // cancels the answer to an older keystroke
    const api = owner()
    if (!api || !v.trim()) { setSites({ q: v, rows: [] }); setAsked({ q: v, rows: [] }); return }
    if (o.suggest && !kw && window.desktop?.omnibox) void window.desktop.omnibox.suggest(o.engine ?? 'google', v.trim().replace(/^\?/, '')).then((rows) => { if (c()) setAsked({ q: v, rows }) }).catch(() => {})
    void api.suggest(v).then((r) => { if (c()) setSites({ q: v, rows: r.rows }) }).catch(() => {})
  }
  const load = () => {
    const api = owner()
    if (!api) { setHome({ top: [], recent: [] }); return }
    void Promise.all([api.top().catch(() => []), api.home().catch(() => null)]).then(([t, h]) => setHome({ top: t, recent: h?.recent ?? [] }))
  }
  const done = () => { setOpen(false); o.input.current?.blur() }
  const activate = (r: OmniRow | undefined, open: OmniOpen = 'same') => {
    if (!r) return
    if (r.kind === 'tab' && r.tabId) { if (view === 'site') setView('chat'); stageDispatch({ t: 'focus', id: r.tabId }); done(); return }
    if (r.kind === 'pin') { const p = pins.find((x) => x.id === r.pinId); if (p) { openPinned(p, setView); done(); return } }
    o.go(r.url, open === 'com' ? 'same' : open); done()
  }
  /** An open tab showing this row's address: Chrome's "Switch to this tab" chip under a history or bookmark row. */
  const switchOf = (r: OmniRow | undefined) => (r && r.kind === 'site' ? tabs.find((t) => addrKey(t.url) === addrKey(r.url)) : undefined)
  const switchTo = (id: string) => { if (view === 'site') setView('chat'); stageDispatch({ t: 'focus', id }); done() }
  const forgetRow = (r: OmniRow) => {
    if (!r.forget) return
    setGone((g) => new Set(g).add(addrKey(r.url)))
    void owner()?.forget(r.url).then(() => { if (typed) lookup(o.text); else load() }).catch(() => {})
  }
  const exitKw = () => { setKw(null); o.setText(o.url) }
  const accept = () => { const v = o.text + comp; o.setText(v); setNoInline(false); lookup(v); o.input.current?.setSelectionRange(v.length, v.length) }

  const onFocus = () => { if (o.text !== o.url) o.setText(o.url); setOpen(true); setTyped(false); setNoInline(false); setSel(-1); setGone(new Set()); load() }
  const onBlur = () => { setOpen(false); if (kw) exitKw() }
  const onChange = (v: string, e: InputEvent) => {
    const k = !kw && o.enabled && /[ \t]$/.test(v) ? keywordOf(v) : undefined // "wikipedia.org " turns into the chip
    if (k) { setKw(k); o.setText(''); setTyped(true); setOpen(true); return }
    o.setText(v); setTyped(true); setOpen(true)
    setNoInline(/^delete/.test(e.inputType ?? '')) // Backspace on the completed part leaves what was typed
    lookup(v)
  }
  /** Returns true when the key was handled here. */
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    const n = rows.length
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!o.enabled) return
      e.preventDefault()
      if (!shown) { setOpen(true); load(); return }
      const d = e.key === 'ArrowDown' ? 1 : -1
      setSel((i) => { const j = i + d; return j >= n ? top : j < top ? n - 1 : j })
    } else if (e.key === 'Tab' && !e.shiftKey && !kw && o.enabled && keywordOf(o.text)) { e.preventDefault(); const k = keywordOf(o.text)!; setKw(k); o.setText(''); setTyped(true) }
    else if (e.key === 'Backspace' && kw && !o.text) { e.preventDefault(); exitKw() }
    else if (e.key === 'Tab' && !e.shiftKey && comp) { e.preventDefault(); accept() }
    else if (e.key === 'Tab' && !e.shiftKey && !act && shown && switchOf(row)) { e.preventDefault(); setAct(true) }
    else if (e.key === 'Tab' && e.shiftKey && act) { e.preventDefault(); setAct(false) }
    else if ((e.key === 'ArrowRight' || e.key === 'End') && comp && !e.shiftKey) { e.preventDefault(); accept() }
    else if (e.key === 'Enter') {
      e.preventDefault()
      const open = omniOpen(e)
      const chip = act ? switchOf(row) : undefined
      if (chip) return switchTo(chip.id)
      const r = shown ? (sel >= 0 ? rows[sel] : undefined) : undefined
      if (r) return activate(r, open)
      const t = o.text.trim()
      if (!t) return
      if (kw) { o.go(kw.url + encodeURIComponent(t), open === 'com' ? 'same' : open); done(); return }
      const first = rows[0]
      if (comp && first) return activate(first, open)
      o.go(open === 'com' ? dotCom(t) : t, open === 'com' ? 'same' : open); done() // go() reads the field as the owner's address or search (webTarget)
    }
    else if (e.key === 'Escape') { // one press puts the page's own address back and leaves the field (as it always did)
      e.preventDefault()
      setOpen(false); setTyped(false); setNoInline(false); setSel(-1); setKw(null); o.setText(o.url); o.input.current?.blur()
    }
    else if (e.key === 'Delete' && e.shiftKey && row?.forget) {
      e.preventDefault()
      forgetRow(row)
    }
  }

  const dropdown = shown ? (
    <div id={listId} className="ab-drop" role="listbox" aria-label={t('Address suggestions')} data-testid="addr-suggest" onMouseDown={(e) => e.preventDefault()}>
      {rows.map((r, i) => {
        const hit = r.kind === 'site' || r.kind === 'tab' || r.kind === 'pin', sw = switchOf(r)
        const bold = (s: string) => { const [x, m, y] = hit ? matchSplit(s, o.text) : [s, '', '']; return m ? <>{x}<b>{m}</b>{y}</> : s }
        return (
          <div key={r.id} className="ab-rowwrap">
            <div id={`${listId}-${i}`} role="option" aria-selected={i === sel} data-kind={r.kind} className={`ab-row${i === sel ? ' sel' : ''}`} onClick={(e) => activate(r, omniOpen(e))}>
              <span className="ab-row-ico">{r.kind === 'search' || r.kind === 'suggest' || r.kind === 'go' ? <Icon name={r.kind === 'go' ? 'globe' : 'search'} size={16} /> : <Favicon url={r.url} size={16} />}</span>
              <span className="ab-row-t truncate">{bold(r.label)}</span>
              <span className={`ab-row-sub truncate${r.kind === 'site' || r.kind === 'tab' || r.kind === 'pin' || r.kind === 'go' ? ' url' : ''}`}>{bold(r.sub)}</span>
              {r.kind === 'tab' && <span className="ab-row-hint">{t('Switch to tab')}</span>}
              {r.kind === 'pin' && <span className="ab-row-hint">{t('Pinned site')}</span>}
              {r.forget && <Button variant="ghost" size="sm" icon="x" tabIndex={-1} className="ab-row-x" aria-label={`Remove ${r.label} from history`} tip="Remove from history" onClick={(e) => { e.stopPropagation(); forgetRow(r) }} />}
            </div>
            {sw && <div className="ab-acts"><Button size="sm" tabIndex={-1} className={`ab-act${act && i === sel ? ' on' : ''}`} onClick={() => switchTo(sw.id)}>{t('Switch to this tab')}</Button></div>}
          </div>
        )
      })}
    </div>
  ) : null
  return {
    value, onChange, onKeyDown, onFocus, onBlur, dropdown,
    /** Keyword search mode: the chip the address bar draws before the field, and how to leave it. */
    chip: kw ? { label: `Search ${kw.label}`, onExit: exitKw } : undefined,
    // Still a textbox to assistive tech and tests (role=combobox would rename the field for everything that looks it up); the list is tied to it by id.
    inputProps: { 'aria-controls': shown ? listId : undefined, 'aria-activedescendant': shown && sel >= 0 ? `${listId}-${sel}` : undefined, 'aria-autocomplete': 'both' as const },
  }
}
