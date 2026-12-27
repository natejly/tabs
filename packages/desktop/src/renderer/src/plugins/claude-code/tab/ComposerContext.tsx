import type { CodeSession } from '@tabs/protocol'
import { useEffect, useRef, useState } from 'react'
import { errText } from '../../../api'
import { Icon } from '../../../components/icons'
import { Button, Menu, Tip, type MenuEntry } from '../../../ui'
import { Combobox, type SelectOption } from '../../../ui/index'
import { tabApi } from './api'
import { workspaceLabel } from './composerLayout'
import { detailsApi, type Details } from './viewApi'
import { t } from '../../../../../shared/i18n'

/** The element's width with its padding, for a narrow or wide layout (a ResizeObserver; null until measured). The element may come later or be replaced, so every render looks; only a new one is observed again. */
export function useWidth(el: React.RefObject<HTMLElement | null>): number | null {
  const [w, setW] = useState<number | null>(null)
  const on = useRef<{ n: HTMLElement; ro: ResizeObserver } | null>(null)
  useEffect(() => {
    const n = el.current
    if (n === (on.current?.n ?? null)) { if (n) setW(n.clientWidth); return } // back from hidden: right in the first frame, before the observer says so
    on.current?.ro.disconnect(); on.current = null
    if (!n || typeof ResizeObserver === 'undefined') return
    const read = () => setW(n.clientWidth), ro = new ResizeObserver(read) // the same measure everywhere: two would take turns, and each turn is a render
    ro.observe(n); on.current = { n, ro }; read()
  })
  useEffect(() => () => { on.current?.ro.disconnect(); on.current = null }, [])
  return w
}

/** Does this engine's CLI have a fast speed (CodeEngineOption.fast)? The Speed control is hidden when not. */
export function useEngineFast(engine: string): boolean {
  const [ok, setOk] = useState(false)
  useEffect(() => { let live = true; void tabApi.engines().then((r) => { if (live) setOk(r.engines.find((e) => e.id === engine)?.fast === true) }).catch(() => undefined); return () => { live = false } }, [engine])
  return ok
}

/** Where the session runs, from the Details route (the git side P10 built): the host, whether it works in a worktree, its branch, and whether switching is safe now. */
export function useSessionContext(s: CodeSession, enabled = true): { d: Details | null; reload(): void } {
  const [d, setD] = useState<Details | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => { if (!enabled) return; let live = true; void detailsApi.get(s.id).then((r) => { if (live) setD(r) }).catch(() => undefined); return () => { live = false } }, [s.id, s.state, s.turns, s.branch, s.cwd, n, enabled])
  return { d, reload: () => setN((x) => x + 1) }
}

/** The computer the session runs on, in the tab's header. Only a session on the server's own computer lacks `machineLabel`; its name comes from Details, fetched once. */
export function HostLabel({ s }: { s: CodeSession }) {
  const [own, setOwn] = useState<string | null>(null)
  useEffect(() => { if (s.machineLabel) return; let live = true; void detailsApi.get(s.id).then((r) => { if (live) setOwn(r.machine) }).catch(() => undefined); return () => { live = false } }, [s.id, s.machineLabel])
  const name = s.machineLabel ?? own
  if (!name) return null
  return <span className="hint ct-host" data-testid="ct-host" aria-label={`Runs on ${name}`}><Icon name="laptop" size={14} /><span className="truncate">{name}</span></span>
}

/**
 * The branch toolbar under the composer: host, workspace and branch. The host and workspace are fixed once a session exists (a menu says so and offers Continue on); the branch is a searchable switch, refused while the session is
 * working (the server checks too). `narrow`: only the branch stays here; the other two move into the More menu.
 */
export function ComposerContext({ s, ctx, narrow, onMove }: { s: CodeSession; ctx: { d: Details | null; reload(): void }; narrow: boolean; /** "Move to another computer…": opens Continue on. */ onMove(): void }) {
  const { d } = ctx
  const [branches, setBranches] = useState<SelectOption[] | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [open, setOpen] = useState<null | 'host' | 'ws'>(null)
  const host = useRef<HTMLButtonElement>(null), ws = useRef<HTMLButtonElement>(null)
  const load = () => { void detailsApi.branches(s.id).then((r) => setBranches([...r.branches.map((b) => ({ value: b, label: b, group: 'Local' })), ...(r.remote ?? []).map((b) => ({ value: b, label: b, group: 'Remote (origin)' }))])).catch((e) => { setBranches([]); setNote({ ok: false, text: errText(e) }) }) }
  useEffect(() => { if (d?.branch) load() }, [s.id, d?.branch]) // eslint-disable-line react-hooks/exhaustive-deps -- load only reads s.id
  useEffect(() => { if (!note?.ok) return; const t = setTimeout(() => setNote(null), 2500); return () => clearTimeout(t) }, [note])
  const hostName = s.machineLabel ?? d?.machine ?? 'This computer'
  const wsName = workspaceLabel(s, d?.worktree)
  const fixed = (what: string) => `${what} is fixed once the session exists.`
  const hostItems: MenuEntry[] = [{ label: hostName, checked: true, onSelect: () => undefined }, 'sep', { label: t('Move to another computer…'), desc: fixed('The host'), onSelect: onMove }]
  const wsItems: MenuEntry[] = [{ label: wsName, checked: true, desc: d?.cwd, onSelect: () => undefined }]
  return (
    <div className="ct-context" role="group" aria-label={t('Where this session runs')} data-testid="ct-context">
      {!narrow && <>
        <Tip label={fixed('The host')}><Button ref={host} variant="ghost" size="sm" className="ct-ctx-chip" aria-haspopup="menu" aria-expanded={open === 'host'} aria-label={`Host: ${hostName}`} onClick={() => setOpen(open === 'host' ? null : 'host')}><Icon name="laptop" size={14} /><span className="truncate">{hostName}</span></Button></Tip>
        <Tip label={fixed('The workspace')}><Button ref={ws} variant="ghost" size="sm" className="ct-ctx-chip" aria-haspopup="menu" aria-expanded={open === 'ws'} aria-label={`Workspace: ${wsName}`} onClick={() => setOpen(open === 'ws' ? null : 'ws')}><Icon name="branch" size={14} /><span className="truncate">{wsName}</span></Button></Tip>
        {open === 'host' && <Menu anchor={host} side="top" align="start" label={t('Host')} items={hostItems} onClose={() => setOpen(null)} />}
        {open === 'ws' && <Menu anchor={ws} side="top" align="start" label={t('Workspace')} items={wsItems} onClose={() => setOpen(null)} />}
      </>}
      {d?.branch && (
        <Combobox label={t('Switch branch')} className="ct-ctx-branch" value={d.branch} options={branches ?? [{ value: d.branch, label: d.branch }]} disabled={d.live} placeholder={t('Find a branch…')}
          onChange={(b) => { if (b !== d.branch) void detailsApi.switchBranch(s.id, b).then(() => { setNote({ ok: true, text: `Switched to ${b}.` }); ctx.reload() }).catch((e) => setNote({ ok: false, text: errText(e) })) }} />
      )}
      {d?.live && d.branch && <span className="hint">{t('Switch branches when the session is idle.')}</span>}
      {note && <span className={note.ok ? 'hint' : 'error-text'} role={note.ok ? 'status' : 'alert'}>{note.text}</span>}
    </div>
  )
}
