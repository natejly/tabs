// T3's thread jumps: while a coding session or the Sessions list is in front, Mod+1..9 open the Nth row shown and the previous / next keys walk the list. Anywhere else these chords keep their app meaning (Bots, browser tabs).
import type { CodeSession, KeyRule } from '@boathouse/protocol'
import { codeDefaults } from '../../../../../shared/codeChords'
import { chordOf, effective } from '../../../../../shared/keybindings'
import { itemFor, replaceItem, stageGet } from '../../../lib/stage'
import { codeApi } from '../api'
import { recent } from './model'
import { openCode } from './openCode'

const HOLD_MS = 180 // just under the app's own badge delay, so the Bot numbers can stand down first
const FLAG = 'data-session-jump'
/** While the badges are up the list keeps its order (SessionsPanel holds its rows). */
export const jumpHeld = (): boolean => typeof document !== 'undefined' && !!document.documentElement?.hasAttribute(FLAG)

/** The front tab's pane when it is a coding one and the keyboard belongs to it; null otherwise. */
function codingPane(): { pane: HTMLElement; session: string | null; tab: string } | null {
  const st = stageGet()
  const cur = st.shown ? st.items.find((i) => i.id === st.current) : undefined
  if (!cur || !((cur.kind === 'code' && !cur.ref.startsWith('term:')) || cur.kind === 'codeview' || (cur.kind === 'pane' && cur.ref === 'Sessions'))) return null
  const pane = document.querySelector<HTMLElement>(`.stage .stage-item[data-tab="${CSS.escape(cur.id)}"]`)
  const at = document.activeElement
  if (!pane || (at && at !== document.body && !pane.contains(at) && !at.closest('.top-rail'))) return null
  if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], .palette, [aria-modal="true"]:not(.fullview)')) return null
  return { pane, session: cur.kind === 'code' ? cur.ref : null, tab: cur.id }
}
const rowsOf = (pane: HTMLElement): HTMLElement[] => [...pane.querySelectorAll<HTMLElement>('.ss .ss-row[data-session]')].filter((x) => x.offsetParent !== null)

/** `list` stepped `dir` places from `cur`, wrapping; with no current one, the first or last. */
export function stepFrom<T>(list: readonly T[], at: number, dir: 1 | -1): T | undefined {
  return list.length ? list[at < 0 ? (dir > 0 ? 0 : list.length - 1) : (at + dir + list.length) % list.length] : undefined
}

/** A narrow coding tab draws no list: walk the list's own order anyway. */
async function stepUnlisted(tab: string, cur: string | null, dir: 1 | -1) {
  const rows: CodeSession[] = recent(await codeApi.sessions({ settled: false }), (id) => id).rows
  const s = stepFrom(rows, rows.findIndex((x) => x.id === cur), dir)
  if (!s || s.id === cur) return
  if (stageGet().items.some((i) => i.kind === 'code' && i.ref === s.id)) openCode(s, s.agentId)
  else replaceItem(tab, itemFor({ type: 'code', id: s.id, title: s.title }, s.agentId))
}

export function installJumpKeys(rules: () => readonly KeyRule[], mac: boolean): () => void {
  const mod = mac ? 'Meta' : 'Control'
  let timer: ReturnType<typeof setTimeout> | undefined
  const off = () => {
    clearTimeout(timer)
    document.documentElement.removeAttribute(FLAG)
    document.querySelectorAll<HTMLElement>('.ss-row[data-jump]').forEach((x) => delete x.dataset.jump)
  }
  const hold = () => {
    const at = codingPane()
    const rows = at ? rowsOf(at.pane) : []
    if (!rows.length) return
    document.documentElement.setAttribute(FLAG, '')
    rows.slice(0, 9).forEach((x, i) => { x.dataset.jump = String(i + 1) })
  }
  const down = (e: KeyboardEvent) => {
    if (e.key === mod) { if (!e.repeat && !e.shiftKey && !e.altKey) { clearTimeout(timer); timer = setTimeout(hold, HOLD_MS) } return }
    const chord = chordOf(e, mac)
    if (!chord) return
    const eff = effective(rules()), defs = codeDefaults(mac)
    const is = (id: string) => eff[id] && (eff[id]!.custom ? eff[id]!.key : defs[id] ?? eff[id]!.key) === chord
    const n = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((i) => is(`agent:${i}`))
    const dir = is('code:nextthread') ? 1 : is('code:prevthread') ? -1 : 0
    if (!n && !dir) return off()
    const at = codingPane()
    if (!at) return
    const rows = rowsOf(at.pane)
    const take = () => { e.preventDefault(); e.stopImmediatePropagation() }
    if (n) { const row = rows[n - 1]; if (row) { take(); if (!e.repeat) row.click() } return } // no such row: the Bot's number stands
    if (!rows.length) { take(); void stepUnlisted(at.tab, at.session, dir as 1 | -1).catch(() => undefined); return }
    const cur = at.session ?? (document.activeElement as HTMLElement | null)?.dataset.session
    const row = stepFrom(rows, rows.findIndex((x) => x.dataset.session === cur), dir as 1 | -1)
    take()
    row?.scrollIntoView({ block: 'nearest' })
    row?.click()
  }
  const up = (e: KeyboardEvent) => { if (e.key === mod) off() }
  window.addEventListener('keydown', down, true)
  window.addEventListener('keyup', up, true)
  window.addEventListener('blur', off)
  return () => { off(); window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('blur', off) }
}
