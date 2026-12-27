import { isMac } from '../ShortcutList'
import { APPROVAL_ALWAYS_LABEL, APPROVAL_CHAT_LABEL, APPROVAL_WAITING, approvalTitleMsg, plainAct, splitEngineTitle, chatScopeHint, grantHint, type Agent, type ApprovalResolution, type EntryBody } from '@boathouse/protocol'
import { tMsg } from '../../lib/msgText'
import { rich } from '../../lib/i18nRich'
import { useCallback, useEffect, useId, useRef, useState, type FC, type ReactNode } from 'react'
import { ApiError, api, errText } from '../../api'
import { formatCountdown } from '../../lib/format'
import { onPastedKey } from '../../lib/secretPaste'
import { coordFromDetail, markerPercent } from '../../plugins/computer/screen'
import { revealCard } from '../../lib/transcriptScroll'
import { emit } from '../../lib/bus'
import { noteAnswered } from '../../lib/inlineAsks'
import { approvalOf } from '../../lib/vault'
import { fieldsBody, KIND_FIELDS, keptSecret, parseSites, SECRET_SAVE_FAILED, type SecretKind } from '../../plugins/vault/lib'
import { Banner, Field, Kbd, Spinner, useNow, Button } from '../../ui'
import type { ReviewProps } from '../../widgets/kit'
import { openItem, type OpenItem } from '../../lib/stage'
import { Icon } from '../icons'
import { Collapse } from './Collapse'
import { PresentationView, PresWarning, TechnicalDetails } from './PresentationView'
import { elideUrls } from '../../lib/elideUrl'
import { BotCrewmate } from '../crewmate/BotCrewmate'
import { botStyleOf } from '../../lib/botColor'
import { CALLS } from '../../lib/bean'
import { isApproveKey, lastShown } from '../../lib/choiceKeys'
import { useViewActive } from '../KeepAlive'
import { t } from '../../../../shared/i18n'

const MAC_KEYS = /Mac/.test(navigator.platform)
const approveKeys = () => (isMac() ? '⌘↵' : 'Ctrl+↵')

type Approval = Extract<EntryBody, { kind: 'approval' }>

const PREVIEW_LABEL = /^(command|content|body|message|text|code|change|instructions)$/i
const PREVIEW_MONO = /^(command|content|code|change)$/i
const PREVIEW_LINES = 4
const DIFF_LINES = 10 // both sides of a small edit are on the face
const linesShown = (label: string) => (/^change$/i.test(label) ? DIFF_LINES : PREVIEW_LINES)

/** What the owner is about to send, write or run, shown without opening anything: the first 4 lines (monospace for commands and files), a fade and "Show all" when there is more. Null for an approval with no content (open a site). */
export function previewOf(p: Approval['presentation'], command?: string): { label: string; text: string; mono: boolean; long: boolean } | null {
  // A plugin that sends no presentation still gets its raw command or change on the face (`card.command`).
  const f = p?.fields?.find((x) => PREVIEW_LABEL.test(x.label) && x.value.trim()) ?? (command?.trim() ? { label: t('Command'), value: command } : undefined)
  if (!f) return null
  const text = f.value.replace(/\s+$/, '')
  return { label: f.label, text, mono: PREVIEW_MONO.test(f.label), long: text.split('\n').length > linesShown(f.label) || text.length > (linesShown(f.label) > PREVIEW_LINES ? 800 : 320) }
}

/** "Bot wants to use your location on X" over "Use your location on X" says one thing twice: drop the line that the title already contains. */
export const repeatsTitle = (line: string, title: string): boolean => { const n = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); return !!n(line) && n(title).includes(n(line)) }

/** "$ rm -rf build ..." above a code block holding that same command says it twice: true when the one-liner is the start of (or all of) the preview text. */
export function repeatsPreview(line: string, preview: string): boolean {
  const n = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const l = n(line.replace(/^\s*(\$|Ran|Run)\s+/i, '').replace(/(\.{3}|\u2026)\s*$/, ''))
  return l.length > 0 && (n(preview).startsWith(l) || n(preview).includes(l))
}

/** The summary line with its target: the recipients or the path, unless the line already says them. */
export function summaryLine(p: Approval['presentation'], summary: string): string {
  const target = p?.fields?.find((x) => /^(to|path|recipients?)$/i.test(x.label))?.value?.trim() || (p?.items ?? []).slice(0, 3).map((i) => i.primary).filter(Boolean).join(', ')
  return target && !summary.includes(target) ? (summary ? `${summary} \u00b7 ${target}` : target) : summary
}

/** "Details" disclosure: a button plus an animated body (was a native <details>, which cannot animate). */
function ApprovalDetails({ children, startOpen = false }: { children: ReactNode; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen)
  const id = useId()
  return (
    <div className={`approval-details${open ? ' open' : ''}`}>
      <button type="button" className="approval-details-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>{t('Details')}<span className={`chev${open ? ' open' : ''}`} aria-hidden="true"><Icon name="chevron" size={12} /></span></button>
      <Collapse open={open} lazy id={id}><div className="approval-details-body">{children}</div></Collapse>
    </div>
  )
}

const TAIL = 200

/** `cut`: the server cut this text (the entry's structured `detailCut`, never a marker inside the text itself). The card says so, and shows the end of it beside the start. */
function Preview({ view, open = false, cut = false }: { view: NonNullable<ReturnType<typeof previewOf>>; open?: boolean; cut?: boolean }) {
  const [all, setAll] = useState(open)
  const clamped = view.long && !all
  const lines = view.text.split('\n')
  const shown = linesShown(view.label)
  const hidden = Math.max(lines.length - shown, 0)
  const diff = /^change$/i.test(view.label)
  const noun = /^command$/i.test(view.label) ? 'command' : 'text'
  return (
    <div className="approval-preview">
      <pre className={`approval-preview-text${view.mono ? ' mono' : ''}${clamped ? ' clamp' : ''}`} style={clamped && diff ? { maxHeight: `calc(${shown} * 20px + 16px)` } : undefined} aria-label={view.label}>{diff ? lines.map((l, i) => <span key={i} className={l.startsWith('+') ? 'diff-add' : l.startsWith('-') ? 'diff-del' : undefined}>{`${l}${i < lines.length - 1 ? '\n' : ''}`}</span>) : view.text}</pre>
      {/* A clamped preview must never hide its end: say so, and show the last line (padding past the clamp is how a command hides its tail). */}
      {clamped && <p className="approval-cut" role="note">{t('{v0}. Read the end before you approve.', { v0: hidden ? `${hidden} more ${hidden === 1 ? 'line' : 'lines'} hidden` : `This ${noun} is longer than shown` })}</p>}
      {clamped && !cut && <pre className="approval-preview-text mono approval-tail" aria-label={`End of ${view.label.toLowerCase()}`}>…{(lines.filter((l) => l.trim()).pop() ?? '').slice(-TAIL)}</pre>}
      {cut && !open && <pre className="approval-preview-text mono approval-tail" aria-label={`End of ${view.label.toLowerCase()}`}>…{view.text.slice(-TAIL)}</pre>}
      {cut && <p className="approval-cut" role="note">{t('Cut: the middle of {v0} is not shown. Deny it unless you recognize all of it.', { v0: /^command$/i.test(view.label) ? 'this command' : 'this text' })}</p>}
      {view.long && <button type="button" className="approval-preview-more" aria-expanded={all} onClick={() => setAll((a) => !a)}>{all ? t('Show less') : t('Show all')}</button>}
    </div>
  )
}

function badgeText(a: Approval, status: Approval['status']): string {
  switch (status) {
    case 'pending': return t(APPROVAL_WAITING)
    case 'approved': return a.decidedBy === 'user' || !a.decidedBy ? 'Approved by you' : 'Approved'
    case 'denied': return a.decidedBy === 'user' ? 'Denied by you' : 'Denied'
    case 'auto_approved': return 'Auto-approved'
    case 'auto_blocked': return a.decidedBy === 'auto-mode' ? 'Blocked by Auto' : 'Auto-blocked'
    case 'expired': return 'Expired'
    case 'skipped': return 'Skipped. You replied in chat'
    case 'stopped': return 'Stopped'
  }
}

/** The server has no pending approval with that id: the first POST landed (or someone else resolved it) and only its response was lost. 410 is different: the card expired and the action did not run. */
export const alreadyHandled = (e: unknown): boolean => e instanceof ApiError && e.status === 404

/** Run a resolve call: a network error (no HTTP status) is retried a few times, since resolving twice is safe (the second answer is 404 = handled). Resolves true when the card was already handled, false on a normal success. */
export async function resolveResilient(call: () => Promise<unknown>, o: { tries?: number; wait?: (ms: number) => Promise<void> } = {}): Promise<boolean> {
  const tries = o.tries ?? 3, wait = o.wait ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)))
  for (let i = 1; ; i++) {
    try { await call(); return false } catch (e) {
      if (alreadyHandled(e)) return true
      if (e instanceof ApiError || i >= tries) throw e
      await wait(400 * i)
    }
  }
}

/** Owner-facing text for a failed resolve: 409 = the card changed, 410 = it expired. */
export function approvalErr(e: unknown): string {
  if (e instanceof ApiError && e.status === 409) return 'This card is out of date. Reopen it to see what will run.'
  if (e instanceof ApiError && e.status === 410) return 'This request expired; the action did not run.'
  return errText(e)
}

/** A target as the owner reads it: percent-escapes decoded (a bad escape just turns %20 into a space), and "a.com on a.com" folded to "a.com". */
export function plainTarget(t: string): string {
  let d = t
  try { d = decodeURIComponent(t) } catch { d = t.replace(/%20/gi, ' ') }
  return d.replace(/^(\S+) on \1$/i, '$1').trim()
}

/** "Fetch a web page?" + "Fetch https://a.b/c" becomes "Approved: Fetch a.b": the line is written at approval time, so it states the decision, not an outcome. Verb from the summary, target from the first item or the rest of the summary; `label` is the card title for the Bot. */
export function resolvedLine(a: Approval, status: Approval['status'], bot: string, elide = true): string {
  const pres = a.presentation
  const label = tMsg(approvalTitleMsg({ title: pres?.title || a.title, toolName: a.toolName, surface: a.surface, intent: a.intent, detail: a.command ?? a.detail }, bot)).replace(/\?+$/, '')
  // Rows saved before the server named elements still carry "[e12]": the ref means nothing to the owner.
  const [verb = '', ...rest] = (a.summary || label).replace(/\s+(?:into\s+)?\[e?\d+\]/g, '').split(/\s+/)
  const v = verb.toLowerCase()
  const plain = /^[a-z]+$/i.test(verb)
  let target = (pres?.items?.[0]?.primary || rest.join(' ')).replace(/\s+(?:into\s+)?\[e?\d+\]/g, '').trim()
  target = plainTarget(target)
  try { if (/^https?:\/\//i.test(target)) target = new URL(target).host } catch { /* keep as is */ }
  if (elide) target = elideUrls(target) // an address is cut in the middle (host and end stay readable); the full line is the button's tooltip
  if (elide && target.length > 80) target = `${target.slice(0, 79)}…`
  // A calendar item carries its time in `secondary`: keep it on the one-liner.
  const when = pres?.items?.length === 1 && pres.items[0]!.icon === 'calendar' && pres.items[0]!.secondary ? ` \u00b7 ${pres.items[0]!.secondary}` : ''
  if (when) target = `\u201c${target}\u201d`
  const done = plain && target ? `${v[0]!.toUpperCase()}${v.slice(1)} ${target}${when}` : label
  // Auto-review cards read as the decision and why: "Auto-approved: <intent> \u2014 <reason>".
  const byAuto = status === 'auto_blocked' && a.decidedBy === 'auto-mode'
  if (((status === 'auto_approved' || status === 'auto_blocked') && a.intent) || byAuto) return `${badgeText(a, status)}: ${a.intent || label}${a.reason ? ` \u2014 ${a.reason}` : ''}`
  switch (status) {
    case 'approved': case 'auto_approved': return `\u2713 Approved: ${done}`
    case 'expired': case 'skipped': case 'stopped': return `${badgeText(a, status)}: ${label}`
    default: return `\u2715 Denied: ${plain && target ? `${v} ${target}` : label.toLowerCase()}`
  }
}

/** The Bot asked to save a secret: the owner types the value here. It goes to the server only, is cleared on submit and on unmount, and never appears in chat. */
function RequestForm({ approval, request, busy, setBusy, setErr, dev }: { approval: Approval; request: NonNullable<ReturnType<typeof approvalOf>['request']>; busy: boolean; setBusy(b: boolean): void; setErr(e: string | null): void; dev: boolean }) {
  const [value, setValue] = useState('')
  const [fv, setFv] = useState<Record<string, string>>({})
  const defs = KIND_FIELDS[request.kind as SecretKind]
  const [shown, setShown] = useState(false)
  const [sites, setSites] = useState(request.sites.join(', '))
  const [tools, setTools] = useState(new Set(request.tools))
  useEffect(() => () => { setValue(''); setFv({}) }, [])
  useEffect(() => (defs ? undefined : onPastedKey((v) => { setValue(v); return true })), [defs]) // a lone pasted key in the composer lands here
  const save = async () => {
    setBusy(true); setErr(null)
    let ok = false
    try {
      await api.answerVaultRequest(approval.approvalId, { ...(defs ? { fields: fieldsBody(fv) ?? {} } : { value }), tools: [...tools], sites: parseSites(sites) })
      ok = true
    } catch (e) { setErr(dev ? errText(e) : SECRET_SAVE_FAILED); setBusy(false) }
    setValue(keptSecret(ok, value))
    if (ok) setFv({})
  }
  return (
    <div className="stack">
      {defs ? defs.map((d) => (
        <Field key={d.key} label={`${d.label} for ${approval.vault?.secret}`}>
          {(id) => <input id={id} className="input grow mono" type={d.secret && !shown ? 'password' : 'text'} value={fv[d.key] ?? ''} autoComplete="off" spellCheck={false} onChange={(e) => setFv((v) => ({ ...v, [d.key]: e.target.value }))} />}
        </Field>
      )) : (
      <Field label={`Value for ${approval.vault?.secret}`}>
        {(id) => (
          <div className="row gap">
            <input id={id} className="input grow mono" type={shown ? 'text' : 'password'} value={value} autoComplete="off" spellCheck={false} onChange={(e) => setValue(e.target.value)} />
            <Button type="button" onClick={() => setShown((x) => !x)} aria-pressed={shown}>{shown ? t('Hide') : t('Show')}</Button>
          </div>
        )}
      </Field>
      )}
      {defs && defs.some((d) => d.secret) && <Button type="button" onClick={() => setShown((x) => !x)} aria-pressed={shown} size="sm">{shown ? t('Hide') : t('Show')}</Button>}
      {request.tools.length > 0 && (
        <fieldset className="stack vault-tools"><legend className="hint">{t('Allowed tools')}</legend>
          {request.tools.map((t) => (
            <label key={t} className="check"><input type="checkbox" checked={tools.has(t)} onChange={() => setTools((s) => { const x = new Set(s); x.has(t) ? x.delete(t) : x.add(t); return x })} /><span className="mono">{t}</span></label>
          ))}
        </fieldset>
      )}
      <Field label={t('Allowed sites')}>{(id) => <input id={id} className="input" value={sites} placeholder={t('empty = any site')} autoComplete="off" spellCheck={false} onChange={(e) => setSites(e.target.value)} />}</Field>
      <div className="approval-actions">
        <Button disabled={busy || !(defs ? fieldsBody(fv) : value)} onClick={() => void save()} variant="primary">{t('Save')}</Button>
        <Button disabled={busy} onClick={() => void api.resolveApproval(approval.approvalId, 'deny', approval.actionHash ?? '').catch((e) => setErr(approvalErr(e)))}>{t('Decline')}</Button>
      </div>
    </div>
  )
}

/** Loading and failure copy for a click approval's picture. Null once the picture is here. */
export function shotCaption(failed: boolean, ready: boolean): string | null {
  if (failed) return "Couldn't load the picture."
  if (!ready) return 'Loading the picture…'
  return null
}

/** What the Bot is about to click: a current screenshot with a marker at the target. Fetched only while the card waits for the owner. */
function ApprovalShot({ agentId, detail }: { agentId: string; detail: string }) {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let url: string | undefined
    let live = true
    api.displayShot(agentId).then((u) => (live ? setSrc((url = u)) : URL.revokeObjectURL(u))).catch(() => { if (live) setFailed(true) })
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [agentId])
  const at = coordFromDetail(detail)
  if (!src) return failed ? <p className="hint" role="status">{shotCaption(true, false)}</p> : <p className="hint" role="status"><Spinner label={t('Loading')} /> {shotCaption(false, false)}</p>
  return (
    <div className="approval-shot">
      <img src={src} alt={t('The Bot\'s screen right now')} />
      {at && <span className="marker" style={markerPercent(at)} aria-hidden />}
    </div>
  )
}

/** A card that still wants an answer: one just answered keeps its waiting look for a moment, but the next key belongs to the card before it. */
const WAITING = '.approval.pending:not([aria-busy])'

/** `reviews`: the plugins' editable previews by type (the app passes the registry; tests pass none). */
export function ApprovalCardView({ approval, dev, agents, reviews = {}, agentId, detailsOpen, fullPreview, answered }: { approval: Approval; dev: boolean; agents?: Agent[]; reviews?: Record<string, FC<ReviewProps>>; /** The Bot whose screen a computer-use approval shows. */ agentId?: string; /** Tests: render with Details already open (the body is lazy). */ detailsOpen?: boolean; /** Show the whole command or change, not the first four lines (a surface with room, like the coding tab). */ fullPreview?: boolean; /** The ask is answered and the card only waits to go: its buttons are off and it asks for nothing. */ answered?: boolean }) {
  const { touchid, canAlways, remember, request } = approvalOf(approval)
  const pres = approval.presentation && { ...approval.presentation, summary: plainAct(approval.presentation.summary ?? '', approval.command ?? approval.detail) }
  const botName = agents?.find((a) => a.id === agentId)?.name ?? 'your Bot'
  const title = tMsg(approvalTitleMsg({ title: pres?.title || approval.title, toolName: approval.toolName, surface: approval.surface, intent: approval.intent, detail: approval.command ?? approval.detail }, botName))
  const engineTitle = pres?.title || approval.title
  const via = /^[^(:]+ \(([^)]*)\)/.exec(engineTitle)?.[1] // a subagent's ask must still say it is the subagent asking
  const engineWho = splitEngineTitle(engineTitle)?.who.concat(via ? ` (${via})` : '')
  const context = [engineWho, approval.context].filter(Boolean).join(' · ')
  const [sending, setBusy] = useState(false)
  const busy = sending || !!answered
  const [guess, setGuess] = useState<Approval['status'] | null>(null) // the owner's own answer, shown before the server's entry update lands (fullPreview); rolled back on error
  const [open, setOpen] = useState(false)
  const [undone, setUndone] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [rule, setRule] = useState<{ rule?: string } | null>(null)
  const [ruleErr, setRuleErr] = useState<{ info: boolean; text: string } | null>(null)
  const [ruleBusy, setRuleBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const bot = agents?.find((a) => a.id === agentId)
  // The character nudges only until the card has been on screen once.
  const [seen, setSeen] = useState(false)
  const [edits, setEdits] = useState<Record<string, unknown>>({})
  const onEdits = useCallback((e: Record<string, unknown>) => setEdits(e), [])
  const Review = approval.review && Object.hasOwn(reviews, approval.review.type) ? reviews[approval.review.type] : undefined

  const expiring = approval.status === 'pending' && typeof approval.expiresAt === 'number'
  const now = useNow(1000, expiring)
  const remaining = expiring ? approval.expiresAt! - now : Infinity
  // The server is authoritative: it settles an expired card and updates the entry. The client clock may be skewed (remote backend), so a pending card keeps its buttons until that update lands.
  // In the chat an answered card folds away (lib/leavingCards.ts), so until the answer lands it keeps its waiting look with the buttons off: a jump to one line first moved everything below it twice. With room to stay (fullPreview) it shows the result at once.
  const status: Approval['status'] = approval.status === 'pending' && fullPreview ? (guess ?? 'pending') : approval.status
  // Unattended and Touch ID cards always show the clock; attended ones (12 hours) only in the last 5 minutes.
  const showClock = expiring && (approval.unattended === true || touchid || remaining < 5 * 60_000)
  const pending = status === 'pending'
  const canRule = approval.unattended === true && (pending || status === 'expired')
  const more = useRef<HTMLDetailsElement>(null)
  const closeMore = () => { if (more.current) more.current.open = false }
  const edited = Object.keys(edits).length > 0
  const showRemember = pending && !!remember && !edited
  const showAlways = pending && canAlways && !edited
  const showRule = canRule && !rule
  const hasDetails = !!(approval.history?.length || (pending && approval.autoReason) || approval.model || approval.edited?.length)
  const hasMore = showRemember || showAlways || showRule
  // A pending card is a title and one summary line; everything else sits behind one Details disclosure. Editable previews and secret forms keep their fields.
  const compact = pending && !(approval.review && Object.hasOwn(reviews, approval.review.type)) && !request
  const oneLine = summaryLine(pres, plainAct((pres?.summary || approval.summary || '').replace(/\s+/g, ' ').trim(), approval.command ?? approval.detail))
  const preview = previewOf(pres, approval.command)
  const toolOnly = oneLine === approval.toolName?.replace(/^claude_code\./, '') // a coding agent's summary can be just "Bash"
  // The Details disclosure opens only onto something the card does not already show above it.
  const previewField = pres?.fields?.find((x) => PREVIEW_LABEL.test(x.label) && x.value.trim())
  const detailText = (approval.detail ?? '').trim()
  const presExtra = !!pres && !!(pres.items?.length || pres.fields?.some((f) => f !== previewField))
  const detailExtra = !!detailText && !(preview ? preview.text.includes(detailText) || detailText.includes(preview.text.trim()) : oneLine.includes(detailText))
  const showDetails = hasDetails || !!approval.intent || presExtra || (pres ? dev && detailExtra : detailExtra)

  useEffect(() => {
    if (approval.status === 'pending' && ref.current) revealCard(ref.current, window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')
  }, [approval.status])

  useEffect(() => {
    const el = ref.current
    if (seen || !el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => { if (e?.isIntersecting) setSeen(true) })
    io.observe(el)
    return () => io.disconnect()
  }, [seen])

  const resolve = async (r: ApprovalResolution) => {
    if (busy) return
    setBusy(true)
    setErr(null)
    try {
      // Touch ID: the Electron main process prompts, then resolves with an HMAC proof; a plain click is never enough.
      if (touchid && r !== 'deny') {
        const t = window.desktop.touchid
        if (!t || !(await t.available())) throw new Error('Touch ID needed. Open Tabs on a Mac')
        await t.approve(approval.approvalId, approval.nonce ?? '', `Tabs: ${approval.summary}`, approval.actionHash ?? '')
      } else {
        setGuess(r === 'deny' ? 'denied' : 'approved')
        if (await resolveResilient(() => api.resolveApproval(approval.approvalId, r, approval.actionHash ?? '', r === 'allow-once' ? edits : undefined))) {
          // Already handled (the first answer landed, its response was lost): no error, just show the card's real state.
          setGuess(null)
          setBusy(false)
          emit('refresh-chat', { agentId })
        } else noteAnswered(approval.approvalId)
      }
    } catch (e) {
      setGuess(null)
      setErr(approvalErr(e))
      setBusy(false)
    }
  }

  // Focus stays in the composer when a card arrives, so the ⌘↵ the button advertises must also work from an empty composer or the page body. The newest waiting card takes it.
  const mountedAt = useRef(Date.now())
  const resolveRef = useRef(resolve)
  resolveRef.current = resolve
  const viewActive = useViewActive() // a chat kept alive but hidden (another Bot shown, Settings in front) must not answer the window-level keys
  useEffect(() => {
    if (!viewActive || !pending || request || ref.current?.closest('.ct-ask')) return // a coding tab's card answers only to ⌘↵ while it has the focus: a stray press from the page body must not approve it
    const onKey = (e: KeyboardEvent) => {
      // Holding ⌘↵ to send auto-repeats: a repeat, a card off screen, or one that arrived a moment ago must not be approved by it.
      if (!isApproveKey(e, MAC_KEYS) || e.defaultPrevented || e.repeat || Date.now() - mountedAt.current < 600) return
      const box = ref.current?.getBoundingClientRect()
      if (!box || box.bottom <= 0 || box.top >= window.innerHeight) return
      const t = e.target as HTMLElement
      const inComposer = t.tagName === 'TEXTAREA' && !!t.closest('.composer') && (t as HTMLTextAreaElement).value === ''
      if (t !== document.body && !inComposer) return
      if (lastShown(document.querySelectorAll(WAITING)) !== ref.current) return
      e.preventDefault()
      void resolveRef.current('allow-once')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pending, request, viewActive])

  // Tell a screen reader a card is waiting; the region lives in App so it exists before the text changes.
  useEffect(() => {
    if (!pending || answered) return
    const live = document.getElementById('a11y-live')
    if (live) live.textContent = `Approval needed: ${title}. Press ${isMac() ? 'Command Shift A' : 'Control Shift A'} to jump to it.`
    return () => { if (live?.textContent?.startsWith('Approval needed')) live.textContent = '' }
  }, [pending, answered, title])
  // Tab from an empty composer lands on the newest waiting card (it sits earlier in the DOM, so Tab would skip past it).
  useEffect(() => {
    if (!viewActive || !pending || request) return
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      const t = e.target as HTMLElement
      if (!(t.tagName === 'TEXTAREA' && t.closest('.composer, .ct-composer') && (t as HTMLTextAreaElement).value === '')) return
      if (lastShown((t.closest('.ct-frame') ?? document).querySelectorAll(WAITING)) !== ref.current) return // a coding tab's composer jumps to its own card, not another tab's
      e.preventDefault()
      ref.current?.focus()
    }
    window.addEventListener('keydown', onTab)
    return () => window.removeEventListener('keydown', onTab)
  }, [pending, request, viewActive])

  const makeRule = async () => {
    setRuleBusy(true)
    setRuleErr(null)
    try {
      setRule(await api.makeRule(approval.approvalId, approval.actionHash ?? '') ?? {})
    } catch (e) {
      setRuleErr(e instanceof ApiError && e.notImplemented
        ? { info: true, text: "Not available yet" }
        : { info: false, text: approvalErr(e) })
    } finally { setRuleBusy(false) }
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    // An open ⋯ menu owns the keys: Esc only closes it (a stray deny counts toward halting the turn), ⌘↵ does nothing.
    if (more.current?.open) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMore(); more.current.querySelector('summary')?.focus() }
      else if (isApproveKey(e, MAC_KEYS)) e.preventDefault()
      return
    }
    if (!pending || request || (e.target as HTMLElement).tagName === 'INPUT') return
    if (isApproveKey(e, MAC_KEYS)) { e.preventDefault(); void resolve('allow-once') }
    else if (e.key === 'Escape') { e.preventDefault(); void resolve('deny') }
  }

  const tone = status === 'pending' ? 'pending' : status === 'approved' || status === 'auto_approved' ? 'ok' : status === 'expired' || status === 'skipped' || status === 'stopped' ? 'muted' : 'bad'

  const resolved = !pending
  // Only a card the owner watched resolve plays the tick; history opened later is already settled.
  const watched = useRef(false)
  if (pending) watched.current = true
  const settled = resolved && watched.current
  const line = resolved ? resolvedLine(approval, status, botName) : ''
  return (
    <div
      ref={ref} style={bot ? botStyleOf(bot) : undefined} className={`approval${bot ? ' bot-scope' : ''} ${tone}${resolved ? ' resolved' : ''}${resolved && open ? ' open' : ''}${settled ? ' settled' : ''}`} tabIndex={resolved ? undefined : 0} role="group" aria-label={`Approval: ${title}`} aria-busy={busy || undefined}
      onKeyDown={onKeyDown}
    >
      {resolved && (
        <div className="approval-row">
          <button type="button" className="approval-line" aria-expanded={open} title={resolvedLine(approval, status, botName, false)} onClick={() => setOpen((o) => !o)}>{line}</button>
          {/* Undo for a denial: the Bot asks again through the normal gate. An approved action already ran, so it has none. */}
          {status === 'denied' && agentId && !undone && <button type="button" className="approval-undo" onClick={() => { setUndone(true); api.sendPrompt(agentId, `I changed my mind about the request I denied (${approval.approvalId}). Ask me to approve it again.`).catch((e) => { setUndone(false); setErr(approvalErr(e)) }) }}>{t('Undo')}</button>}
        </div>
      )}
      {(!resolved || open) && <>
      <div className="approval-head">
        {!pending && <BotCrewmate agent={bot ?? { name: botName }} mood="idle" size={40} />}
        <div className="approval-head-text">
          {!pending && <div className="approval-eyebrow">{badgeText(approval, status)}</div>}
          <span className="approval-title">{title}</span>
          {!compact && approval.intent && <div className="approval-intent">{approval.intent}</div>}
        </div>
        {touchid && <span className="badge warn"><Icon name="fingerprint" size={12} /> {t('Touch ID')}</span>}
      </div>
      {compact ? (
        <>
          {oneLine && !toolOnly && !repeatsTitle(oneLine, title) && !(preview && repeatsPreview(oneLine, preview.text)) && <div className="approval-sub approval-one" title={oneLine}>{elideUrls(oneLine, 72)}</div>}
          {pres?.warning && <PresWarning text={pres.warning} />}
          {(approval.context || approval.open || engineWho) && (
            <div className="approval-context">
              {(approval.context || engineWho) && <span className="approval-context-text truncate" title={context}>{context}</span>}
              {approval.open && <Button variant="ghost" size="sm" className="approval-open" onClick={() => openItem({ kind: approval.open!.kind, ref: approval.open!.ref, botId: agentId ?? '', title: approval.open!.title ?? approval.open!.label } as OpenItem, {})}>{approval.open.label}</Button>}
            </div>
          )}
          {preview && <Preview view={preview} open={fullPreview} cut={approval.detailCut === true} />}
          {showDetails && (
            <ApprovalDetails startOpen={detailsOpen}>
              {approval.intent && <div className="approval-intent">{approval.intent}</div>}
              {pres ? <PresentationView p={{ ...pres, warning: undefined }} agents={agents} inDetails /> : approval.detail ? <pre className="approval-detail">{approval.detail}</pre> : null}
              {pres && dev && approval.detail && <pre className="approval-detail">{approval.detail}</pre>}
              {approval.history?.length ? <div className="approval-hint">{t('{length} earlier, each approved by you: {v1}', { length: approval.history.length, v1: approval.history.join(', ') })}</div> : null}
              {approval.autoReason && <div className="approval-hint">{t('Auto: {autoReason}', { autoReason: approval.autoReason })}</div>}
              {approval.model && <div className="approval-sub">{t('{v0} suggests: {v1} — {reason}', { v0: bot?.name ?? 'Your Bot', v1: approval.model.decision === 'allow' ? 'Approve' : 'Ask you', reason: approval.model.reason })}</div>}
              {approval.edited?.length ? <div className="approval-sub">{t('You changed: {v0}', { v0: approval.edited.join(', ') })}</div> : null}
            </ApprovalDetails>
          )}
        </>
      ) : Review && approval.review ? (
        <>
          <div className="approval-sub">{plainAct(pres?.summary || approval.summary, approval.command ?? approval.detail)}</div>
          {pres?.warning && <PresWarning text={pres.warning} />}
          <Review data={approval.review.data} pending={pending} onEdits={onEdits} />
        </>
      ) : pres ? <PresentationView p={pres} agents={agents} /> : (
        <>
          {(approval.summary || !approval.detail) && <div className="approval-sub">{plainAct(approval.summary, approval.command ?? approval.detail)}</div>}
          {approval.detail && <TechnicalDetails detail={approval.detail} />}
        </>
      )}
      {!compact && (pres || Review) && dev && approval.detail && <TechnicalDetails detail={approval.detail} />}
      {/* Below what the card shows, so a closed disclosure is not read as the header of the fields above it. */}
      {!compact && hasDetails && (
        <ApprovalDetails startOpen={detailsOpen}>
          {approval.history?.length ? <div className="approval-hint">{t('{length} earlier, each approved by you: {v1}', { length: approval.history.length, v1: approval.history.join(', ') })}</div> : null}
          {pending && approval.autoReason && <div className="approval-hint">{t('Auto: {autoReason}', { autoReason: approval.autoReason })}</div>}
          {approval.model && <div className="approval-sub">{t('{v0} suggests: {v1} — {reason}', { v0: bot?.name ?? 'Your Bot', v1: approval.model.decision === 'allow' ? 'Approve' : 'Ask you', reason: approval.model.reason })}</div>}
          {approval.edited?.length ? <div className="approval-sub">{t('You changed: {v0}', { v0: approval.edited.join(', ') })}</div> : null}
        </ApprovalDetails>
      )}
      {/* One quiet line, not tucked in the disclosure: why this card asked (outside content, Auto check down, ...). */}
      {approval.note && <div className="approval-hint">{approval.note}</div>}
      {pending && !request && <div className="sr-only">{rich('From the message box: Tab or <k>{keys}</k> jumps here.', { k: (c) => <Kbd>{c}</Kbd> }, { keys: isMac() ? '⇧⌘A' : 'Ctrl+Shift+A' })}</div>}
      {pending && approval.surface === 'computer' && agentId && <ApprovalShot agentId={agentId} detail={approval.detail || approval.summary} />}
      {pending && showClock && (
        <div className="approval-expiry tnum" role="timer">{t('Expires in {v0}', { v0: formatCountdown(Math.max(0, remaining)) })}</div>
      )}
      {pending && request && <RequestForm approval={approval} request={request} busy={busy} setBusy={setBusy} setErr={setErr} dev={dev} />}
      {(pending || canRule) && !(pending && request) && (
        <div className="approval-actions">
          {pending && (
            <>
              <Button disabled={busy} onClick={() => resolve('allow-once')} title={t('Approve ({keys})', { keys: approveKeys() })} variant="primary">
                {Object.keys(edits).length ? t('Approve with changes') : t('Approve')} <Kbd>{approveKeys()}</Kbd>
              </Button>
              <Button disabled={busy} onClick={() => resolve('deny')} title={t('Not now: deny this request (Esc)')}>
                {t('Not now')} <Kbd>{t('Esc')}</Kbd>
              </Button>
              {approval.chatScope && !Object.keys(edits).length && (
                <Button disabled={busy} onClick={() => resolve('always-chat')} title={chatScopeHint(approval)} aria-description={chatScopeHint(approval)} variant="ghost">{t(APPROVAL_CHAT_LABEL)}</Button> /* the sentence is the tooltip: the footer stays three buttons */
              )}
            </>
          )}
          {hasMore && (
            <details ref={more} className="approval-more" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) e.currentTarget.open = false }}>
              <summary aria-label={t('More options')} title={t('More options: always allow, make a rule')}><Icon name="moreH" size={14} /><span className="approval-more-label">{t('More')}</span></summary>
              <div className="bar-pop menu g-surface">
                {showRemember && <Button disabled={busy} onClick={() => { closeMore(); void resolve('always') }} title={remember} variant="ghost">{remember}</Button>}
                {showAlways && (
                  <Button disabled={busy} onClick={() => { closeMore(); void resolve('always') }} title={grantHint(approval, botName)} variant="ghost">
                    {t(APPROVAL_ALWAYS_LABEL)}
                    <span className="menu-hint">{grantHint(approval, botName)}</span>
                  </Button>
                )}
                {showRule && <Button disabled={ruleBusy} loading={ruleBusy} onClick={() => { closeMore(); void makeRule() }} variant="ghost">{t('Make this a rule')}</Button>}
              </div>
            </details>
          )}
        </div>
      )}
      {canRule && !rule && approval.rule && <div className="approval-hint">{rich('Rule to add: <b>{rule}</b>', { b: (c) => <strong>{c}</strong> }, { rule: approval.rule })}{pending && <> {t('Making it a rule does not run this one.')}</>}</div>}
      {rule && (
        <Banner kind="info">{rule.rule ? rich('Rule added: <b>{rule}</b>', { b: (c) => <strong>{c}</strong> }, { rule: rule.rule }) : t('Rule added.')}</Banner>
      )}
      {ruleErr && <Banner kind={ruleErr.info ? 'info' : 'error'}>{ruleErr.text}</Banner>}
      {err && <div className="error-text" role="alert">{err}</div>}
      </>}
    </div>
  )
}
