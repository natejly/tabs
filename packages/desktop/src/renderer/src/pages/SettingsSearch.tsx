import { emit } from '../lib/bus'
import { openAppNext } from '../lib/tour'
import { SETTINGS_PAGE_LABELS, searchRemoved, searchSettings, type SettingsEntry } from '@boathouse/protocol'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { useDismiss } from '../ui/index'
import { Icon } from '../components/icons'
import { setAppsFilter } from '../lib/appsFilter'
import { flashSetting } from '../lib/settingsFocus'
import { macHost } from '../../../shared/platformWords'
import { revealCodingAgents } from '../components/CodingAgents'
import type { BotTab, SettingsPage } from '../lib/nav'
import { msg, t } from '../../../shared/i18n'

const BOT_TAB_LABEL: Record<string, string> = { model: msg('Model'), permissions: msg('Permissions'), memory: msg('Memory'), routines: msg('Routines'), spending: msg('Spending'), computer: msg('Computer') }
/** Section names, in the words the page list uses. */
export const PAGE_LABELS: Record<SettingsPage, string> = SETTINGS_PAGE_LABELS
/** Where a row lives, for the results list: a page, or "On each Bot › <tab>". */
export const whereOf = (x: SettingsEntry): string => x.section.startsWith('bot/') ? t('On each Bot › {tab}', { tab: t(BOT_TAB_LABEL[x.section.slice(4)] ?? 'Settings') }) : t(PAGE_LABELS[x.section as SettingsPage] ?? x.section)
/** The Bot editor tab a `bot/<tab>` section opens. Model and Permissions are parts of the General tab. */
export const botTabOfSection = (section: string): BotTab => { const t = section.slice(4); return t === 'model' || t === 'permissions' ? 'general' : (t as BotTab) }

/** Settings search: a combobox over every row, found by name, keyword or an old name; picking one opens the page (or the Bot) it lives on. */
export function SettingsSearch() {
  const { devMode, setPage, setEditor, agents, selected, page } = useApp()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const list = useId()
  const box = useRef<HTMLDivElement>(null)
  const onApps = page === 'connections' || page === 'integrations'
  useEffect(() => { setAppsFilter(onApps ? q : ''); return () => setAppsFilter('') }, [q, onApps])
  const hits = useMemo(() => searchSettings(q).filter((x) => (x.tier !== 'dev' || devMode) && (!x.macOnly || macHost())).slice(0, 12), [q, devMode])
  const gone = useMemo(() => searchRemoved(q), [q])
  useEffect(() => setActive(0), [q])
  // T3's shortcut: ⌘F or / focuses the search, unless a field, menu or dialog above Settings has the keys.
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable
      if (!((e.key === 'f' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey))) return
      if (document.querySelectorAll('[aria-modal="true"]:not(.fullview)').length > 1 || document.querySelector('[role="menu"]')) return // a dialog or menu above Settings has the keys
      e.preventDefault(); input.current?.focus(); input.current?.select()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // Close on a press outside, not on blur: a click on a result must land first. Escape and Tab are handled on the input.
  useDismiss({ active: open && !!q.trim(), onDismiss: () => setOpen(false), inside: [box], escape: false })
  const go = (x: SettingsEntry) => {
    setOpen(false); setQ('')
    if (x.section.startsWith('bot/')) {
      const bots = agents.filter((a) => a.kind === 'bot')
      const bot = (selected?.kind === 'bot' ? selected : undefined) ?? bots.find((a) => a.isMain) ?? bots[0]
      if (bot) setEditor({ agent: bot, tab: botTabOfSection(x.section), more: x.section === 'bot/model' || x.section === 'bot/permissions' })
      return
    }
    revealCodingAgents(x.id)
    if (x.id.startsWith('apps.view.') && x.section === 'connections') { openAppNext(x.id.slice('apps.view.'.length)); emit('apps:open') } // these live on the app's own page
    if (x.section === 'connections' && x.id.startsWith('coding.') && x.id !== 'coding.outside-agents') { openAppNext('claude-code'); emit('apps:open') } // these rows live inside the Claude Code app's page
    setPage(x.section as SettingsPage)
    flashSetting(x.id)
  }
  const showing = open && !!q.trim()
  const optId = (i: number) => `${list}-${i}`
  // Focus leaving by keyboard must release the open layer, or Settings' own Esc stays blocked (hasOpenLayer).
  return (
    <div className="set-search" role="search" ref={box} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false) }}>
      <Icon name="search" size={14} />
      <input ref={input} type="search" role="combobox" aria-label={t('Search settings')} aria-autocomplete="list" aria-expanded={showing} aria-controls={list} aria-activedescendant={showing && hits[active] ? optId(active) : undefined}
        placeholder={onApps ? t('Search settings, apps and skills') : t('Search settings')} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!hits.length) return
            e.preventDefault(); setOpen(true)
            setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length)
          } else if (e.key === 'Enter') { if (showing && hits[active]) { e.preventDefault(); go(hits[active]!) } }
          else if (e.key === 'Escape') { if (showing) { e.preventDefault(); e.stopPropagation(); setOpen(false) } else if (q) { e.preventDefault(); setQ('') } }
          else if (e.key === 'Tab') setOpen(false)
        }} />
      {showing && (
        <div className="set-search-list">
          <div id={list} role="listbox" aria-label={t('Settings results')}>
            {hits.map((x, i) => (
              <button key={x.id} id={optId(i)} type="button" role="option" tabIndex={-1} aria-selected={i === active} data-hit={x.id} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => go(x)}>
                <span className="grow truncate">{t(x.label)}</span><span className="hint">{whereOf(x)}</span>
              </button>
            ))}
          </div>
          {hits.length === 0 && gone.length === 0 && <span className="hint set-search-none">{t('No setting matches')}</span>}
          {gone.map((r) => (
            <div key={r.label} className="set-search-gone" role="note"><span className="grow truncate">{r.label}</span><span className="hint">{r.where}</span></div>
          ))}
        </div>
      )}
    </div>
  )
}
