import type { Agent } from '@boathouse/protocol'
import { useEffect, useId, useRef, useState } from 'react'
import { siteOfUrl } from '../../../../shared/webUrl'
import { errText } from '../../api'
import { botStyleOf } from '../../lib/botColor'
import { handOff, type HandOffPage, type HandOffResult } from '../../lib/handOff'
import { canShareLogin, HAND_NOTE, IDENTITY_HINT, isIdentitySite, HAND_TASK_DEFAULT, HAND_TASK_LABEL, HAND_TITLE, LOGIN_HINT, LOGIN_LABEL, SENSITIVE_REASON } from '../../lib/webTab'
import { Avatar } from '../../ui'
import './handoff.css'

/**
 * "Hand this page to <Bot>?": what to do (prefilled), which Bot (a select), whether to share the login for this one site (on, unless the site is sensitive).
 * Hand off posts the task in the Bot's Main chat as the owner's message (lib/handOff.ts). PR A's toolbar mounts this too; `move` swaps the page into the Bot's view.
 */
export function HandOffSheet({ page, bots, botId, onBot, onClose, onDone, move, toast }: {
  page: HandOffPage
  bots: Agent[]
  botId: string
  onBot(id: string): void
  onClose(): void
  onDone?(r: HandOffResult, botId: string): void
  move?(botId: string, url: string): void | Promise<void>
  toast?(message: string): void
}) {
  const bot = bots.find((b) => b.id === botId) ?? bots[0]
  const ref = useRef<HTMLDivElement>(null)
  const ids = { task: useId(), bot: useId() }
  const [task, setTask] = useState(HAND_TASK_DEFAULT)
  const [share, setShare] = useState(() => !isIdentitySite(siteOfUrl(page.url))) // identity providers start off: one click would share the whole account
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const site = siteOfUrl(page.url)
  const can = canShareLogin(site)
  const identity = can && isIdentitySite(site)
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const down = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose() }
    document.addEventListener('keydown', key); document.addEventListener('pointerdown', down); window.addEventListener('blur', onClose) // a click in the page moves focus to the webview
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', down); window.removeEventListener('blur', onClose) }
  }, [onClose])
  if (!bot) return null
  // A dialog traps focus: Tab and Shift+Tab wrap inside the sheet (Esc and Cancel are the ways out).
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !ref.current) return
    const f = [...ref.current.querySelectorAll<HTMLElement>('input:not(:disabled), select:not(:disabled), button:not(:disabled)')]
    const a = document.activeElement, first = f[0], last = f.at(-1)
    if (!first || !last) return
    if (e.shiftKey && a === first) { e.preventDefault(); last.focus() } else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus() } else if (!ref.current.contains(a)) { e.preventDefault(); first.focus() }
  }
  const go = async () => {
    setBusy(true); setErr('')
    try {
      const r = await handOff(page, bot.id, task, share && can, { botName: bot.name, ...(move ? { move } : {}), ...(toast ? { toast } : {}) })
      onDone?.(r, bot.id)
      onClose()
    } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <div ref={ref} className="hos bot-scope" style={botStyleOf(bot)} role="dialog" aria-modal="true" aria-label={HAND_TITLE(bot.name)} onKeyDown={trap}>
      <div className="hos-head"><Avatar agent={bot} size={36} /><div><div className="hos-title">{HAND_TITLE(bot.name)}</div><div className="hos-page truncate">{page.title || site || page.url}</div></div></div>
      <label className="hos-field" htmlFor={ids.task}>{HAND_TASK_LABEL(bot.name)}</label>
      <input id={ids.task} className="hos-input" value={task} autoFocus onFocus={(e) => e.currentTarget.select()} onChange={(e) => setTask(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !busy) { e.preventDefault(); void go() } }} />
      <label className="hos-field" htmlFor={ids.bot}>Hand to</label>
      <select id={ids.bot} className="hos-input" value={bot.id} onChange={(e) => onBot(e.target.value)}>{bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
      {site && (
        <label className={`check hos-share${can ? '' : ' off'}`}>
          <input type="checkbox" checked={can && share} disabled={!can} onChange={(e) => setShare(e.target.checked)} /> {LOGIN_LABEL(site)}
        </label>
      )}
      {identity && !share && <p className="hos-hint">{IDENTITY_HINT(bot.name, site!)}</p>}
      {site && <p className="hos-hint">{can ? LOGIN_HINT() : SENSITIVE_REASON(site, bot.name)}</p>}
      <p className="hos-note">{HAND_NOTE(bot.name)}</p>
      {err && <p className="hos-err" role="alert">{err}</p>}
      <div className="hos-act">
        <button type="button" className="btn sm" onClick={onClose}>Cancel</button>
        <button type="button" className="btn sm hos-go" disabled={busy} aria-busy={busy} onClick={() => void go()}>Hand off</button>
      </div>
    </div>
  )
}
