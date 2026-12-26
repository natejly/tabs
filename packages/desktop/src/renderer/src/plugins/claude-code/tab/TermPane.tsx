import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from '../../../context'
import { emit } from '../../../lib/bus'
import { openIn } from '../../../lib/editorPref'
import { Button, Tip, type MenuEntry } from '../../../ui'
import { ContextMenu } from '../../../ui/Menu' // the new menu: MenuEntry rows (ui.tsx's is the legacy MenuItem one)
import { TermView, type TermHandle, type TermPage } from '../../coding/TermView'
import { isTermFindKey, termCmdKey, type TermCmd } from '../../coding/termKeys'
import { absPath, type TermHit } from '../../coding/termLinks'
import { quoteTerm } from './reviewComments'
import { t } from '../../../../../shared/i18n'
import './view.css'

/**
 * One terminal with T3's furniture around it: right-click menu (Add to chat, Copy, Paste, Select all, Jump to start and latest), a find bar over the scrollback (⌘F, Ctrl+Shift+F elsewhere),
 * clickable URLs and file paths, and the terminal-manager chords (`onCmd`). Text size and screen-reader mode come from Settings.
 * `sessionId` is the coding session whose composer "Add to chat" fills; a terminal in no session (the New tab's) has none.
 */
export function TermPane({ label, sessionId, cwd, load, open, onData, onResize, onCmd, autoFocus }: { label: string; sessionId?: string; cwd?: string; load: (after: number) => Promise<TermPage>; open?: () => Promise<WebSocket>; onData?: (d: string) => void; onResize?: (c: number, r: number) => void; /** A manager chord (new, close, split, cycle); true = taken. */ onCmd?: (c: TermCmd) => boolean; autoFocus?: boolean }) {
  const { settings, toast } = useApp()
  const h = useRef<TermHandle | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [find, setFind] = useState<{ q: string; count: number; index: number } | null>(null)
  const findRef = useRef(find)
  findRef.current = find
  const input = useRef<HTMLInputElement>(null)
  const cmdRef = useRef(onCmd)
  cmdRef.current = onCmd
  const mac = /Mac/.test(navigator.platform)
  const run = (q: string, mode: 'newest' | 'keep' | 'next' | 'prev') => { const r = h.current?.find(q, mode) ?? { count: 0, index: -1 }; setFind({ q, ...r }) }
  const closeFind = () => { h.current?.clearFind(); setFind(null); h.current?.focus() }
  useEffect(() => { if (find) input.current?.focus() }, [find === null]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // output keeps arriving: re-search so the count and the match follow it
    if (!find) return
    const t = setInterval(() => { const f = findRef.current; if (f?.q) run(f.q, 'keep') }, 800)
    return () => clearInterval(t)
  }, [find === null]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (autoFocus) requestAnimationFrame(() => h.current?.focus()) }, [autoFocus])
  const key = useCallback((e: KeyboardEvent) => {
    if (isTermFindKey(e, mac)) { setFind((f) => f ?? { q: '', count: 0, index: -1 }); input.current?.focus(); input.current?.select(); return true }
    const c = termCmdKey(e, mac)
    return !!c && !!cmdRef.current?.(c)
  }, [mac])
  const openUrl = useCallback((href: string, system: boolean) => {
    const d = { href, beside: false, handled: false, alt: system }
    emit('open-link', d) // the app's own browser, the way a link in chat opens (the modifier flips Settings > Browser > Open links in)
    if (!d.handled) void window.desktop.openExternal(href).catch(() => {})
  }, [])
  const link = useCallback((hit: TermHit, system: boolean) => {
    if (hit.kind === 'url') return openUrl(hit.text, system)
    const home = /^(?:\/Users|\/home)\/[^/]+/.exec(cwd ?? '')?.[0]
    const abs = absPath(hit.path!, cwd, home)
    if (!abs) return toast(t('That path is relative and this terminal has no folder.'))
    void openIn(abs, hit.line ? { line: hit.line, column: hit.col } : undefined).then((r) => { if (!r) toast(`Could not open ${abs} (it may not exist).`) })
  }, [cwd, toast, openUrl])
  const sel = () => h.current?.selection() ?? null
  const items = (): MenuEntry[] => {
    const s = sel()
    return [
      ...(sessionId ? [{ label: t('Add to chat'), icon: 'plus' as const, disabled: !s, onSelect: () => { if (s) quoteTerm(sessionId)(s.text) } }] : []),
      { label: t('Copy'), icon: 'copy' as const, disabled: !s, shortcut: mac ? '⌘C' : 'Ctrl+Shift+C', onSelect: () => h.current?.copy() },
      { label: t('Paste'), disabled: !onData, shortcut: mac ? '⌘V' : 'Ctrl+Shift+V', onSelect: () => void h.current?.paste() },
      { label: t('Select all'), shortcut: mac ? '⌘A' : 'Ctrl+Shift+A', onSelect: () => h.current?.selectAll() },
      'sep',
      { label: t('Jump to start'), shortcut: mac ? '⌘⇧Home' : 'Ctrl+Shift+Home', onSelect: () => h.current?.jumpStart() },
      { label: t('Jump to latest'), shortcut: mac ? '⌘⇧End' : 'Ctrl+Shift+End', onSelect: () => h.current?.jumpLatest() },
    ]
  }
  return (
    <div className="tp" role="group" aria-label={`Terminal ${label}`} data-testid="term-pane" onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }) }}>
      <TermView load={load} open={open} onData={onData} onResize={onResize} surface fontSize={settings.terminalFontSize} screenReader={settings.terminalScreenReader} onReady={(x) => { h.current = x; if (x && autoFocus) x.focus() }} onLink={link} onOpenPage={(u) => openUrl(u, false)} onKey={key} onQuote={sessionId ? quoteTerm(sessionId) : undefined} />
      {find && (
        <div className="tp-find" role="search" data-testid="term-find">
          <input ref={input} value={find.q} placeholder={t('Find in terminal')} aria-label={t('Find in terminal')}
            onChange={(e) => run(e.target.value, 'newest')}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind() } else if (e.key === 'Enter') { e.preventDefault(); run(find.q, e.shiftKey ? 'prev' : 'next') } }} />
          <span className="tp-count" aria-live="polite">{find.q ? (find.count ? `${find.index + 1} of ${find.count}` : t('No matches')) : ''}</span>
          <Tip label={t('Previous match')}><Button size="sm" variant="ghost" aria-label={t('Previous match')} disabled={!find.count} onClick={() => run(find.q, 'prev')}>{t('Prev')}</Button></Tip>
          <Tip label={t('Next match')}><Button size="sm" variant="ghost" aria-label={t('Next match')} disabled={!find.count} onClick={() => run(find.q, 'next')}>{t('Next')}</Button></Tip>
          <Tip label={t('Close')}><Button size="sm" variant="ghost" icon="x" aria-label={t('Close find')} onClick={closeFind} /></Tip>
        </div>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items()} onClose={() => { setMenu(null); h.current?.focus() }} label={t('Terminal')} />}
    </div>
  )
}
