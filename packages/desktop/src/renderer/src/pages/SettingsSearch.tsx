import { SETTINGS_PAGE_LABELS, searchRemoved, searchSettings, type SettingsEntry } from '@boathouse/protocol'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { useDismiss } from '../ui/index'
import { Icon } from '../components/icons'
import { setAppsFilter } from '../lib/appsFilter'
import { revealCodingAgents } from '../components/CodingAgents'
import type { BotTab, SettingsPage } from '../lib/nav'

const BOT_TAB_LABEL: Record<string, string> = { model: 'Model', permissions: 'Permissions', memory: 'Memory', routines: 'Routines', spending: 'Spending', computer: 'Computer' }
/** Section names, in the words the page list uses. */
export const PAGE_LABELS: Record<SettingsPage, string> = SETTINGS_PAGE_LABELS
/** Where a row lives, for the results list: a page, or "On each Bot › <tab>". */
export const whereOf = (x: SettingsEntry): string => x.section.startsWith('bot/') ? `On each Bot › ${BOT_TAB_LABEL[x.section.slice(4)] ?? 'Settings'}` : PAGE_LABELS[x.section as SettingsPage] ?? x.section
/** The Bot editor tab a `bot/<tab>` section opens. Model and Permissions are parts of the General tab. */
export const botTabOfSection = (section: string): BotTab => { const t = section.slice(4); return t === 'model' || t === 'permissions' ? 'general' : (t as BotTab) }

const flash = (id: string) => {
  let tries = 0
  const t = setInterval(() => {
    const el = document.querySelector<HTMLElement>(`.settings-page [data-setting="${id}"]`)
    if (el) { clearInterval(t); el.scrollIntoView({ block: 'center' }); el.classList.add('set-hit'); setTimeout(() => el.classList.remove('set-hit'), 1800) }
    else if (++tries > 20) clearInterval(t)
  }, 100)
}

/** Settings search: a combobox over every row, found by name, keyword or an old name; picking one opens the page (or the Bot) it lives on. */
export function SettingsSearch() {
  const { devMode, setPage, setEditor, agents, selected, page } = useApp()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const list = useId()
  const box = useRef<HTMLDivElement>(null)
  const onApps = page === 'connections'
  useEffect(() => { setAppsFilter(onApps ? q : ''); return () => setAppsFilter('') }, [q, onApps])
  const hits = useMemo(() => searchSettings(q).filter((x) => x.tier !== 'dev' || devMode).slice(0, 8), [q, devMode])
  const gone = useMemo(() => searchRemoved(q), [q])
  useEffect(() => setActive(0), [q])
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
    setPage(x.section as SettingsPage)
    flash(x.id)
  }
  const showing = open && !!q.trim()
  const optId = (i: number) => `${list}-${i}`
  // Focus leaving by keyboard must release the open layer, or Settings' own Esc stays blocked (hasOpenLayer).
  return (
    <div className="set-search" role="search" ref={box} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false) }}>
      <Icon name="search" size={14} />
      <input type="search" role="combobox" aria-label="Search settings" aria-autocomplete="list" aria-expanded={showing} aria-controls={list} aria-activedescendant={showing && hits[active] ? optId(active) : undefined}
        placeholder={onApps ? 'Search settings, apps and skills' : 'Search settings'} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)}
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
          <div id={list} role="listbox" aria-label="Settings results">
            {hits.map((x, i) => (
              <button key={x.id} id={optId(i)} type="button" role="option" tabIndex={-1} aria-selected={i === active} data-hit={x.id} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => go(x)}>
                <span className="grow truncate">{x.label}</span><span className="hint">{whereOf(x)}</span>
              </button>
            ))}
          </div>
          {hits.length === 0 && gone.length === 0 && <span className="hint set-search-none">No setting matches</span>}
          {gone.map((r) => (
            <div key={r.label} className="set-search-gone" role="note"><span className="grow truncate">{r.label}</span><span className="hint">{r.where}</span></div>
          ))}
        </div>
      )}
    </div>
  )
}
