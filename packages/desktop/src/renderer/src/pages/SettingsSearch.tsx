import { searchRemoved, searchSettings, type SettingsEntry } from '@boathouse/protocol'
import { useEffect, useId, useMemo, useState } from 'react'
import { useApp } from '../context'
import { Icon } from '../components/icons'
import { setAppsFilter } from '../lib/appsFilter'
import type { BotTab, SettingsPage } from '../lib/nav'

const BOT_TAB_LABEL: Record<string, string> = { model: 'Model', permissions: 'Permissions', memory: 'Memory', routines: 'Routines', spending: 'Spending', computer: 'Computer' }
/** Section names, in the words the page list uses. */
export const PAGE_LABELS: Record<SettingsPage, string> = {
  general: 'General', models: 'Models', safety: 'Safety', connections: 'Connections', voice: 'Voice & shortcuts', advanced: 'Advanced',
  'advanced/tuning': 'Agent tuning', 'advanced/engines': 'Engines & Macs', 'advanced/server': 'Server & logs',
}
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

/** Settings search: finds every row by name, keyword or an old name, and opens the page (or the Bot) it lives on. */
export function SettingsSearch() {
  const { devMode, setPage, setEditor, agents, selected, page } = useApp()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const list = useId()
  const onApps = page === 'connections'
  useEffect(() => { setAppsFilter(onApps ? q : ''); return () => setAppsFilter('') }, [q, onApps])
  const hits = useMemo(() => searchSettings(q).filter((x) => x.tier !== 'dev' || devMode).slice(0, 8), [q, devMode])
  const gone = useMemo(() => searchRemoved(q), [q])
  const go = (x: SettingsEntry) => {
    setOpen(false); setQ('')
    if (x.section.startsWith('bot/')) {
      const bots = agents.filter((a) => a.kind === 'bot')
      const bot = (selected?.kind === 'bot' ? selected : undefined) ?? bots.find((a) => a.isMain) ?? bots[0]
      if (bot) setEditor({ agent: bot, tab: botTabOfSection(x.section), more: x.section === 'bot/model' || x.section === 'bot/permissions' })
      return
    }
    setPage(x.section as SettingsPage)
    flash(x.id)
  }
  return (
    <div className="set-search" role="search">
      <Icon name="search" size={14} />
      <input type="search" aria-label="Search settings" aria-controls={list} placeholder={onApps ? 'Search settings, apps and skills' : 'Search settings'} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) go(hits[0]); else if (e.key === 'Escape') { setQ(''); setOpen(false) } }} />
      {open && q.trim() && (
        <div id={list} className="set-search-list" role="listbox" aria-label="Settings results">
          {hits.length === 0 && gone.length === 0 && <span className="hint set-search-none">No setting matches</span>}
          {hits.map((x) => (
            <button key={x.id} type="button" role="option" aria-selected="false" data-hit={x.id} onMouseDown={(e) => e.preventDefault()} onClick={() => go(x)}>
              <span className="grow truncate">{x.label}</span><span className="hint">{whereOf(x)}</span>
            </button>
          ))}
          {gone.map((r) => (
            <div key={r.label} className="set-search-gone" role="note"><span className="grow truncate">{r.label}</span><span className="hint">{r.where}</span></div>
          ))}
        </div>
      )}
    </div>
  )
}
