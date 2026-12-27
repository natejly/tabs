import { treeMentions } from './filesTree'
import { askSide } from './SideChat'
import { CODE_BYPASS_MODE, decidesSentence, permissionLabel, permissionOf, engineLabel, codeCommands, rankSkills, skillAt, skillExpandAt, skillForEngine, skillTokens, filterCommands, type CodeWithdrawn, type CodeMentionMachine, type CodeMentionModel, type CodeMentionPr, type CodeMentionProject, type CodeMentionSession, parseGoal, planPrompt, promptFor, resolveCommand, reviewPrompt, slashQuery, type CodeAttachmentRef, type CodeCommand, type CodeMode, type CodeSendExtras, type CodeSession } from '@boathouse/protocol'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, errText } from '../../../api'
import { useApp } from '../../../context'
import { emit, on, requestCodeComposer } from '../../../lib/bus'
import { useFilesHere } from '../useCodeMachines'
import { splitDrop } from './folders'
import { enterSends, folderPathText, promptLengthError } from '../../../lib/composerPrefs'
import { enterAction, followUp } from './enterAction'
import { pastedTextFile } from './largePaste'
import { mentionsOf, NOT_RECALLING, recallKey, rememberMentions } from './recall'
import { sessionVariant } from '../../../lib/sendVariants'
import { primeStartBox } from '../../../components/NewTabCoding'
import { confirmCodeMode } from '../../../lib/codeMode'
import { getDraft, onDraftReplaced, replaceDraft, setDraft } from '../../../lib/composerDrafts'
import { sessionDraftKey } from './draftKey'
import { codeModeEntries, modeOf } from '../../../lib/composerMode'
import { ccModeOf } from './claude'
import { useCodeConfig } from '../../coding/hooks'
import { useDesktopPlugins } from '../../../lib/useDesktopPlugins'
import { Button, Menu, Tip, type MenuEntry } from '../../../ui'
import { DictateButton, DictateStatus, useDictateInsert, useDictationOn } from '../../../components/DictateButton'
import { dictateShortcut, getDictation } from '../../../lib/dictation'
import { ComposerShell } from '../../../components/ComposerShell'
import { ComposerField, type FieldHandle } from '../../../components/composer/ComposerField'
import { usePastedSecrets } from '../../../components/usePastedSecrets'
import { ContextDial } from './ContextDial'
import { ModelChip } from './ModelChip'
import { CcChip } from './CcChip'
import { showSuggestion } from './CcParts'
import { visible } from './clean'
import { bashCommand, bashLine, isClaude } from './claude'
import { composerActions } from './index'
import { AttachStrip, mentionAt, Picker, useAttach, type Row } from './ComposerExtras'
import { addReview, clearSent, pastedReview, undoReview, useReviews, withReviews } from './reviewComments'
import { ReviewChips } from './ReviewChips'
import { tabApi } from './api'
import { gitCommit, gitPr } from './gitCommands'
import { ContinueDialog, openSession } from './Handoff'
import { parseThreadLink } from '../../../lib/mdActions'
import { pasteThreadLink } from '../sessions/threadLink'
import { takeHeld } from '../sessions/droppedFiles'
import { chatLinkId, keptModels, keptPrs, keptSessions, mentionRows, prAt, prRows, sessionToken } from './mentions'
import { DeleteScratchDialog, TurnIntoProjectDialog } from './ScratchActions'
import { limitUntil } from '../status'
import { enforcesAsk } from './model'
import { useEngineCommands } from './useCommands'
import { SkillChips } from '../../../components/SkillChips'
import { codeApi } from '../api'
import { usageLimitsText } from '../../../lib/usageLimitsText'
import { useComposerStash } from '../../../components/ComposerStash'
import { compactChipShows, compactLabel } from './compactChip'
import { ComposerContext, useEngineFast, useSessionContext, useWidth } from './ComposerContext'
import { compactComposer, contextStripShows, workspaceLabel } from './composerLayout'
import { t } from '../../../../../shared/i18n'

/** The session's own permission mode, as the Permissions menu shows it: what the session really runs at, whatever set it (its pick, its Bot, Claude Code's own mode). */
function usePermission(s: CodeSession) {
  const { agents, settings } = useApp()
  const { config } = useCodeConfig()
  const [err, setErr] = useState<string | null>(null)
  const [picked, setPicked] = useState<CodeMode | undefined>() // the answer to our own change, until the session read catches up
  useEffect(() => setPicked(undefined), [s.startMode])
  const me = agents.find((a) => a.id === s.agentId)
  const botSkip = !!me?.skipPermissions && !s.noSkip && !(picked ? picked !== 'skip' : s.ownerMode) // a stricter pick for this session wins over its Bot's Skip
  const own = picked ?? s.startMode
  const base: CodeMode = own ?? modeOf(me, settings.autonomy)
  const cc = picked ? 'default' : ccModeOf(s) // Claude Code's own mode, set by an older session or a start option
  const edits = base === 'ask' && (cc === 'acceptEdits' || (!own && !!s.branch && (config?.permissions?.mode ?? 'auto') === 'auto'))
  const mode: CodeMode = botSkip || cc === CODE_BYPASS_MODE ? 'skip' : edits ? 'edits' : base
  const pick = async (m: CodeMode) => {
    if (m === permissionOf(mode)) return
    if (!(await confirmCodeMode(mode, m, config?.defaultMode === 'skip'))) return
    try {
      setPicked((await tabApi.setMode(s.id, m)).startMode)
      emit('code:update', { sessionId: s.id })
      setErr(null)
    } catch (e) { setErr(errText(e)) }
  }
  const items = codeModeEntries(mode, (m) => void pick(m), { workflow: !!s.noSkip })
  return { mode, label: permissionLabel(mode), err, items }
}

/** Permission chip. An engine that cannot enforce Ask shows who decides instead. `open` is held by the composer so `/mode` can open it. */
function PermissionChip({ s, open, setOpen }: { s: CodeSession; open: boolean; setOpen(v: boolean): void }) {
  const btn = useRef<HTMLButtonElement>(null)
  const { mode, label, err, items } = usePermission(s)
  if (!enforcesAsk(s)) return <Tip label={decidesSentence(engineLabel(s))}><Button variant="ghost" size="sm" className="ct-perm cshell-txt cshell-perm" aria-label={t('Agent decides what to ask')}>{t('Agent decides')}</Button></Tip>
  const full = mode === 'skip'
  return (
    <>
      <Tip whenCut label={label}><Button ref={btn} variant="ghost" size="sm" icon={full ? 'warn' : undefined} className={`ct-perm cshell-txt cshell-perm${full ? ' full' : ''}`} aria-label={`Permission: ${label}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><span className="ct-perm-full">{label}</span>{full && <span className="ct-perm-short">{t('Full')}</span>}</Button></Tip>
      {err && <span className="error-text ct-err truncate">{err}</span>}
      {open && <Menu anchor={btn} side="top" align="start" label={t('Permissions')} items={items} onClose={() => setOpen(false)} />}
    </>
  )
}

/**
 * Send any time: the starting Bot may be sending too. While a turn runs, the owner's follow-up setting picks what Enter does: Steer hands the message to the engine's own queue (read at the next tool result of the same turn),
 * Queue holds it on the server until the turn ends; ⌘Enter does the other one. ⌘Enter on an empty box sends what is already queued, now (nothing, while idle). Esc interrupts a running turn
 * (the @ and / lists take Esc first).
 */
/** The send button's tip while a turn runs: what each Enter does under the owner's two settings. */
const followUpHint = (mode: 'queue' | 'steer', mac: boolean, needsMod: boolean): string => {
  const mod = mac ? '⌘' : 'Ctrl+', send = needsMod ? `${mod}Enter` : 'Enter', other = needsMod ? `${mod}${mac ? '⇧' : 'Shift+'}Enter` : `${mod}Enter`
  const step = t('Read after the current step'), turn = t('Waits for this turn to end')
  return mode === 'steer' ? `${step} (${send}). ${turn} (${other})` : `${turn} (${send}). ${step} (${other})`
}
/** A Files-tree row dragged onto the composer carries its worktree path under this type (Files.tsx). */
const TREE_FILE = 'application/x-tabs-file'
const TREE_FILES = 'application/x-tabs-files' // several rows at once: a JSON array of worktree paths
const SESSION_DRAG = 'text/x-session', SESSION_TITLE = 'text/x-session-title' // set by the Sessions list row
export function CodeComposer({ editLast, history, s, onSend, onGoal, onStop, onEnd, stopping, onView, busy, queued, onSendQueued }: {
  s: CodeSession
  /** Up arrow in an empty box: take the newest waiting message back for editing (absent: nothing waits). */ editLast?(): void
  /** The owner's earlier messages here, newest first (ArrowUp walks them). */ history?(): readonly string[]
  onSend(text: string, steer: boolean, extras?: CodeSendExtras): Promise<boolean>; /** `/goal …` typed as a message. */ onGoal?(text: string | null): Promise<boolean>; busy: boolean
  /** `/stop` and the Stop button: stop the current turn, keep the session. `/end` and Force stop: end the session's process. `/diff`, `/files`: open that view beside the tab. */ onStop?(): void; onEnd?(): void; /** Messages queued behind the running turn, and "Send now" for them (⌘Enter on an empty box). */ queued?: number; onSendQueued?(): void; /** An interrupt was sent and is not confirmed yet. */ stopping?: boolean; onView?(v: 'diff' | 'files'): void
}) {
  const [dragging, setDragging] = useState(false)
  const draftKey = sessionDraftKey(s.id)
  const [text, setText] = useState(() => getDraft(draftKey)) // survives a Bot switch (the tab remounts) and a reload
  useEffect(() => { setDraft(draftKey, text) }, [draftKey, text])
  useLayoutEffect(() => onDraftReplaced(draftKey, (from, to) => setText((t) => (t === from ? to : t))), [draftKey]) // layout: registered before a list mounting with it expires drafts
  // Words the session accepted are no longer a draft. Cleared in the store, which clears the box: it may have left the page while the send was in flight, or hold newer words by now.
  const sent = () => replaceDraft(draftKey, text, '')
  const restoreFiles = useRef<(refs: CodeAttachmentRef[]) => void>(() => {})
  // An edited waiting message comes back here (the server has withdrawn it); saving sends it again at the end of the queue, Esc sends the original back.
  const [editing, setEditing] = useState<CodeWithdrawn | null>(null)
  useEffect(() => on('code-edit-queued', (d) => { const r = d as { sessionId: string } & CodeWithdrawn; if (r.sessionId !== s.id) return; setEditing({ text: r.text, hold: r.hold, attachments: r.attachments }); setText(r.text); if (r.attachments) restoreFiles.current(r.attachments); area.current?.focus() }), [s.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => on('code-insert', (d) => { const r = d as { sessionId: string; text: string }; if (r.sessionId !== s.id) return; setText((t) => (t ? `${t}\n\n${r.text}` : r.text)); area.current?.focus() }), [s.id]) // a pick on a file page of this session: its file, selector and element (WebTab)
  const running = s.live && (s.state === 'running' || s.state === 'waiting')
  const limit = !!limitUntil(s)
  // Compact before send: a long Claude session whose prompt cache has lapsed offers /compact first; the chip is a switch for the next send.
  const idleSince = useRef(Date.now())
  const [now, setNow] = useState(Date.now())
  const [compactFirst, setCompactFirst] = useState(false)
  useEffect(() => { if (running) idleSince.current = Date.now() }, [running])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t) }, [])
  const compactChip = compactChipShows({ claude: isClaude(s), running: !!running, tokens: s.context?.tokens ?? 0, idleMs: now - idleSince.current, sleeping: !!s.sleepingAt, ttlMs: s.cacheTtlMs })
  const mac = /Mac/.test(navigator.platform)
  const unresponsive = running && /^Not responding/.test(s.step ?? '')
  const [caret, setCaret] = useState(0)
  const [refs, setRefs] = useState<string[]>([])
  const [mods, setMods] = useState<CodeMentionModel[]>([]) // the @ list's third group: models, to steer delegation
  const [projs, setProjs] = useState<CodeMentionProject[]>([]) // the @ list's Projects group: a pick inserts the folder path
  const [machs, setMachs] = useState<CodeMentionMachine[]>([]) // the @ list's Computers group
  const [pickedMachs, setPickedMachs] = useState<{ id: string; token: string }[]>([])
  const [pickedModels, setPickedModels] = useState<string[]>([])
  const [prs, setPrs] = useState<CodeMentionPr[] | null>(null) // the # list
  const [pickedPrs, setPickedPrs] = useState<number[]>([])
  const [files, setFiles] = useState<string[] | null>(null)
  const [pick, setPick] = useState(0)
  const [hush, setHush] = useState(false)
  const [modeOpen, setModeOpen] = useState(false)
  const [plusOpen, setPlusOpen] = useState(false)
  const plusBtn = useRef<HTMLButtonElement>(null)
  const [continueOpen, setContinueOpen] = useState(false)
  const [git, setGit] = useState<{ text: string; error?: boolean } | null>(null)
  const [gitBusy, setGitBusy] = useState(false)
  const [sess, setSess] = useState<CodeMentionSession[]>([]) // the @ list's second group: other sessions of this repo
  const [picked, setPicked] = useState<{ id: string; token: string }[]>([])
  const [scratchDlg, setScratchDlg] = useState<{ kind: 'project'; name?: string } | { kind: 'discard' } | null>(null) // /project and /discard, scratch sessions only
  const att = useAttach(s)
  restoreFiles.current = att.restore
  const pasteInline = useRef(false) // ⌘/Ctrl+Shift+V pastes without the key check
  const pasted = usePastedSecrets({ enabled: useApp().settings.secretPasteGuard !== false, addToText: (t) => setText((x) => (x && !/\s$/.test(x) ? `${x} ${t}` : x + t)), onError: (m) => att.setNotice(m) })
  const reviews = useReviews(s.id) // quoted lines and comments from the diff, files and transcript
  const area = useRef<FieldHandle>(null)
  const dictOn = useDictationOn(), dictId = `code:${s.id}`
  useDictateInsert(dictId, area, (v, c) => { setText(v); setCaret(c); requestAnimationFrame(() => area.current?.setSelectionRange(c, c)) })
  const pickFile = useRef<HTMLInputElement>(null)
  const filesHere = useFilesHere(s.machineId) // a folder is added by its path, which means something only where the session runs
  const addFolders = (paths: string[]) => { if (!paths.length) return; if (!filesHere) return att.setNotice('Folders can only be added when the session runs on this computer'); setText((t) => `${t}${t && !/\s$/.test(t) ? ' ' : ''}${folderPathText(paths)} `); area.current?.focus() }
  const { settings } = useApp()
  // The composer footer: below 620 px the secondary controls fold into a "More composer controls" menu, and the branch strip keeps only the branch.
  const shell = useRef<HTMLElement>(null)
  const narrow = compactComposer(useWidth(shell))
  const stripOn = contextStripShows(s, settings.keepComposerContext === true)
  const sctx = useSessionContext(s, stripOn)
  const fastOk = useEngineFast(s.engine ?? 'claude-code')
  const [moreOpen, setMoreOpen] = useState(false)
  const moreBtn = useRef<HTMLButtonElement>(null)
  const repoFound = useEngineCommands(s.scratch ? undefined : s.repoId, s.engine, s.id)
  const found = s.agentCommands ?? repoFound // an ACP agent lists its own
  const hiddenSkills = settings.disabledSkills ?? []
  const listed = found.filter((f) => f.source !== 'skill' || (settings.slashSkills !== false && !hiddenSkills.includes(f.name))) // Settings > Chat: skills in the slash menu, hidden skills
  const all = codeCommands(s.engine, 'session', listed, { scratch: !!s.scratch })
  const skillNames = found.filter((f) => f.source === 'skill' && f.invoke !== 'agent' && !hiddenSkills.includes(f.name)).map((f) => f.name)
  const at = hush ? undefined : mentionAt(text, caret)
  const hash = hush || at ? undefined : prAt(text, caret)
  const dollar = hush || at || hash ? undefined : skillAt(text, caret) // the skill picker
  const expand = hush || at || hash || dollar ? undefined : skillExpandAt(text, caret) // `:name` pastes a skill's instructions
  const expandHits = expand ? found.filter((f) => f.source === 'skill' && f.invoke !== 'agent' && !hiddenSkills.includes(f.name) && f.name.toLowerCase().startsWith(expand.query.toLowerCase())).slice(0, 20) : []
  const dollarHits = dollar ? rankSkills(found, dollar.query, hiddenSkills) : []
  const chipSkills = skillTokens(text, skillNames).map((n) => ({ name: n, description: found.find((f) => f.name === n)?.desc ?? '' }))
  const slashQ = hush || at || hash || dollar || expand ? undefined : slashQuery(text)
  const cmds = slashQ !== undefined ? filterCommands(all, slashQ) : []
  useEffect(() => { // the @ list: the worktree's files (secrets are never in it), re-asked as the word changes
    if (!at) { setFiles(null); setSess([]); setMods([]); setProjs([]); setMachs([]); return }
    let dead = false
    const t = setTimeout(() => void tabApi.files(s.id, at.query).then((r) => { if (!dead) { setFiles(r.files); setSess(r.sessions ?? []); setMods(r.models ?? []); setProjs(r.projects ?? []); setMachs(r.machines ?? []); setPick(0) } }).catch(() => { if (!dead) { setFiles([]); setSess([]); setMods([]) } }), 120)
    return () => { dead = true; clearTimeout(t) }
  }, [at?.query, !!at, s.id]) // eslint-disable-line react-hooks/exhaustive-deps -- `at` is derived from the two it names
  useEffect(() => { // the # list: open pull requests, re-asked as the word changes
    if (!hash) { setPrs(null); return }
    let dead = false
    const t = setTimeout(() => void tabApi.prs(s.id, hash.query).then((r) => { if (!dead) { setPrs(r.prs); setPick(0) } }).catch(() => { if (!dead) setPrs([]) }), 150)
    return () => { dead = true; clearTimeout(t) }
  }, [hash?.query, !!hash, s.id]) // eslint-disable-line react-hooks/exhaustive-deps -- `hash` is derived from the two it names
  const rows: Row[] = hash && prs ? prRows(prs) : at && files ? mentionRows(files, sess, mods, projs, machs) : dollar ? dollarHits.map((c) => ({ key: `skill:${c.name}`, label: `$${c.name}${c.label ? ` · ${c.label}` : ''}`, desc: `${c.desc}${c.invoke === 'user' ? ' (you only)' : ''}${c.scope === 'repo' ? ' · project' : ''}` })) : expand ? expandHits.map((c) => ({ key: `expand:${c.name}`, label: `:${c.name}`, desc: `Paste its instructions: ${c.desc}` })) : slashQ !== undefined ? cmds.map((c) => ({ key: c.name, label: `/${c.name}${c.arg ? ` ${c.arg}` : ''}`, desc: c.desc })) : []
  const open = !!(dollar && dollarHits.length) || !!(expand && expandHits.length) || !!(hash && prs?.length) || !!(at && files) || (slashQ !== undefined && !!cmds.length)
  const choose = (i: number) => {
    const r = rows[i]
    if (!r) return
    if (dollar && r.key.startsWith('skill:')) {
      const word = `$${r.key.slice(6)}`
      setText(`${text.slice(0, dollar.start)}${word} ${text.slice(caret)}`)
      const c = dollar.start + word.length + 1
      requestAnimationFrame(() => { area.current?.focus(); area.current?.setSelectionRange(c, c); setCaret(c) })
    } else if (expand && r.key.startsWith('expand:')) {
      const name = r.key.slice(7), from = expand.start, to = caret
      void codeApi.skillBody(name, s.scratch ? undefined : s.repoId, s.engine).then((b) => {
        setText((t) => `${t.slice(0, from)}${b.body}${t.slice(to)}`)
        requestAnimationFrame(() => area.current?.focus())
      }).catch((e) => att.setNotice(errText(e)))
    } else if (hash && r.key.startsWith('pr:')) {
      const word = r.label
      setText(`${text.slice(0, hash.start)}${word} ${text.slice(caret)}`); setPrs(null)
      setPickedPrs((a) => (a.includes(Number(r.key.slice(3))) ? a : [...a, Number(r.key.slice(3))]))
      const c = hash.start + word.length + 1
      requestAnimationFrame(() => { area.current?.focus(); area.current?.setSelectionRange(c, c); setCaret(c) })
    } else if (at) {
      const word = r.key.startsWith('session:') || r.key.startsWith('model:') || r.key.startsWith('machine:') ? r.label : r.key.startsWith('project:') ? r.key.slice(8) : `@${r.key}` // a session mention reads as its title; a file as its path
      const next = `${text.slice(0, at.start)}${word} ${text.slice(caret)}`
      setText(next); setFiles(null)
      if (r.key.startsWith('session:')) setPicked((a) => (a.some((x) => x.id === r.key.slice(8)) ? a : [...a, { id: r.key.slice(8), token: sessionToken(r.desc ?? '') }]))
      else if (r.key.startsWith('machine:')) setPickedMachs((a) => (a.some((x) => x.id === r.key.slice(8)) ? a : [...a, { id: r.key.slice(8), token: r.label.slice(1) }]))
      else if (r.key.startsWith('project:')) { /* the folder path is the whole mention: plain text, nothing attached */ }
      else if (r.key.startsWith('model:')) setPickedModels((a) => (a.includes(r.key.slice(6)) ? a : [...a, r.key.slice(6)]))
      else setRefs((a) => (a.includes(r.key) ? a : [...a, r.key]))
      const c = at.start + word.length + 1
      requestAnimationFrame(() => { area.current?.focus(); area.current?.setSelectionRange(c, c); setCaret(c) })
    } else {
      const c = cmds[i]!
      if (c.action === 'skill') { setText(`$${c.name} `); setCaret(c.name.length + 2); requestAnimationFrame(() => area.current?.focus()); return }
      if (!c.arg) { setText(''); void run(c, '', `/${c.name}`); return } // nothing to add after it: choosing it runs it
      setText(`/${r.key} `); setCaret(r.key.length + 2); requestAnimationFrame(() => area.current?.focus())
    }
  }
  /** /clear: the agent forgets this conversation but the session stays (same view, folder and machine). Words after it become the first message of the cleared conversation and its title. */
  const fresh = async (prompt: string): Promise<boolean> => {
    try { await tabApi.clear(s.id, prompt); att.setNotice(null); return true } catch (e) { att.setNotice(errText(e)); return false }
  }
  /** One command, from the menu or typed whole: Boathouse's own act here, the engine's (and skills) go to it as the message exactly as typed. */
  // One goal change at a time: a second Enter while the first is still being sent is the same change (the box used to keep its text until the server answered, so a double Enter sent `/goal` twice).
  const goalBusy = useRef(false)
  const sendGoal = async (text: string | null): Promise<boolean> => {
    if (!onGoal || goalBusy.current) return false
    goalBusy.current = true
    try { return await onGoal(text) } finally { goalBusy.current = false }
  }
  const run = async (c: CodeCommand, arg: string, typed: string): Promise<boolean> => {
    if (c.action === 'skill') { setText(`$${c.name}${arg ? ` ${arg}` : ' '}`); area.current?.focus(); return false } // Codex names skills with a dollar sign
    if (c.action === 'model') { setContinueOpen(true); return true }
    if (c.action === 'mode') { setModeOpen(true); return true }
    if (c.action === 'clear') return fresh(arg)
    if (c.action === 'side') { if (!arg) { att.setNotice('Ask something, like "/side why does this fail?"'); return false } try { await askSide(s, arg); att.setNotice(null); return true } catch (e) { att.setNotice(errText(e)); return false } } // a side chat: its own session, opened beside this one
    if (c.action === 'stop') { if (!running) { att.setNotice('Nothing is running.'); return false } att.setNotice(null); onStop?.(); return true } // the turn, not the session
    if (c.action === 'end') { if (!s.live) { att.setNotice('The session is already closed.'); return false } att.setNotice(null); onEnd?.(); return true }
    if (c.action === 'project') { if (!s.scratch) return false; setScratchDlg({ kind: 'project', ...(arg ? { name: arg } : {}) }); return true }
    if (c.action === 'discard') { if (!s.scratch) return false; setScratchDlg({ kind: 'discard' }); return true }
    if (c.action === 'diff' || c.action === 'files') { onView?.(c.action); return true }
    if (c.action === 'usageLimits') { try { setGit({ text: usageLimitsText(await api.usageLimits(), settings.usageShows === 'remaining') }); return true } catch (e) { setGit({ text: errText(e), error: true }); return false } } // the pooled plan limits as the line above the box: no model turn
    if (c.action === 'gitCommit' || c.action === 'gitPr') { // Boathouse does the git (Codex's sandbox cannot): the result is the status line above the box
      if (gitBusy) return false
      setGitBusy(true); setGit({ text: c.action === 'gitCommit' ? 'Committing…' : 'Pushing and opening the pull request…' })
      try { setGit({ text: await (c.action === 'gitCommit' ? gitCommit(s.id, arg) : gitPr(s.id, arg, s.title)) }); return true } catch (e) { setGit({ text: errText(e), error: true }); return false } finally { setGitBusy(false) }
    }
    if (c.action === 'prompt') return onSend(promptFor(c, arg), false) // /commit, /pr: said to the agent in words
    if (c.action === 'help') { setGit({ text: `Commands: ${all.map((x) => `/${x.name}`).join(' ')}. Type / to see what each does.` }); return true } // runs and clears the box; the line above it lists them (typing / opens the menu with each line)
    if (c.action === 'plan') return onSend(planPrompt(arg), false)
    if (c.action === 'review') return onSend(reviewPrompt(arg), false)
    if (c.action === 'goal') { if (!arg) { att.setNotice('Say what done looks like, like "/goal all tests pass". "/goal clear" removes it.'); return false } return sendGoal(/^(clear|off|none)$/i.test(arg) ? null : arg) }
    return onSend(typed, false) // the engine's own command or a skill: `/<name> args` as the message
  }
  /** ⌘⌥↵ (or ⌘↵ while idle): after the message is accepted, open the start box on this session's project, engine and model for the next one. */
  const openNext = () => { primeStartBox({ repoId: s.repoId, engine: s.engine ?? 'claude-code', botId: s.agentId, ...(s.model ? { model: s.model } : {}) }); requestCodeComposer(s.agentId) }
  const recall = useRef(NOT_RECALLING)
  const go = async (opposite = false, next = false) => {
    setEditing(null)
    recall.current = NOT_RECALLING
    const hold = running && !limit && ((!!editing?.hold && !opposite) || followUp(settings.followUpDefault, opposite) === 'queue') // a usage-limit wait has no turn: it queues by itself
    const send = (text: string, extras?: CodeSendExtras) => onSend(text, false, hold ? { ...extras, hold } : extras)
    const t = text.trim()
    if (promptLengthError(withReviews(t, reviews))) return // the line under the box says why
    if ((!t && !att.ids.length && !reviews.length) || att.busy) return
    if (pasted.pending) { att.setNotice('Secure or remove the pasted keys first'); return }
    if (bashCommand(t, s) === null && pasted.vet(t, () => void go(opposite))) return
    const bash = bashCommand(t, s)
    if (bash !== null) { // bash mode: runs now in the session's folder; Claude Code sees it with the next message
      if (gitBusy) return
      setGitBusy(true); setGit({ text: 'Running\u2026' })
      try { setGit({ text: bashLine(await tabApi.bash(s.id, bash)) }); sent() } catch (e) { setGit({ text: errText(e), error: true }) } finally { setGitBusy(false) }
      return
    }
    const g = parseGoal(t)
    if (g && onGoal) { if (goalBusy.current) return; setText(''); if (!(await sendGoal(g.text))) setText((cur) => cur || t); return }
    const cmd = resolveCommand(t, all)
    if (cmd) { if (await run(cmd.cmd, cmd.arg, t)) { sent(); setRefs([]) } return }
    if (compactChip && compactFirst) { if (!(await onSend('/compact', false))) return; setCompactFirst(false) } // Compact and send: the summary first, the message queues behind it
    const msg = withReviews(skillForEngine(t, s.engine, skillNames), reviews), sentReviews = reviews.length
    const mentioned = refs.filter((r) => t.includes(`@${r}`)) // a mention the owner deleted is not sent
    const others = [...new Set([...keptSessions(t, picked), ...reviews.flatMap((r) => (r.from ? [r.from] : []))])]
    const machines = keptSessions(t, pickedMachs), models = keptModels(t, pickedModels), prNums = keptPrs(t, pickedPrs)
    rememberMentions(s.id, msg, { refs: mentioned, picked, pickedMachs, pickedModels, pickedPrs })
    // Words alone clear at once so the next message can be typed and sent while this one is in flight; a refusal puts them back unless something new was typed. Attachments keep the old order: cleared only once accepted.
    const extras = { ...(att.ids.length ? { attachments: att.ids } : {}), ...(mentioned.length ? { files: mentioned } : {}), ...(others.length ? { sessions: others } : {}), ...(models.length ? { models } : {}), ...(prNums.length ? { prs: prNums } : {}), ...(machines.length ? { machines } : {}) }
    if (att.ids.length) { if (await send(msg, extras)) { sent(); if (next) openNext(); clearSent(s.id); setRefs([]); setPicked([]); setPickedModels([]); setPickedPrs([]); setPickedMachs([]); att.clear(); att.setNotice(null) }; return }
    const [r0, p0] = [refs, picked]
    setText(''); setRefs([]); setPicked([]); setPickedModels([]); setPickedPrs([]); setPickedMachs([]); att.setNotice(null); if (sentReviews) clearSent(s.id)
    if (!(await send(msg, extras))) { for (const { id: _id, ...r } of reviews) addReview(s.id, r); setRefs((cur) => (cur.length ? cur : r0)); setPicked((cur) => (cur.length ? cur : p0)) } else if (next) openNext() // the words stay in the transcript as a failed send with Retry
  }
  const stash = useComposerStash({
    mac,
    snapshot: () => { const docs = att.items.flatMap((x) => (x.ref ? [x.ref] : [])); return text.trim() || docs.length ? { text, docs, meta: { refs, picked, pickedModels, pickedPrs } } : null },
    apply: (d, expired) => {
      const m = (d.meta ?? {}) as { refs?: string[]; picked?: typeof picked; pickedModels?: string[]; pickedPrs?: number[] }
      setText((t) => (t.trim() && d.text ? `${t}\n\n${d.text}` : t || d.text))
      setRefs((c) => [...new Set([...c, ...(m.refs ?? [])])]); setPicked((c) => [...c, ...(m.picked ?? [])]); setPickedModels((c) => [...c, ...(m.pickedModels ?? [])]); setPickedPrs((c) => [...c, ...(m.pickedPrs ?? [])])
      att.restore((d.docs ?? []) as CodeAttachmentRef[])
      if (expired) att.setNotice(`${expired} stashed file${expired === 1 ? '' : 's'} expired after 24 hours: attach again.`)
      area.current?.focus()
    },
    clear: () => { setText(''); setRefs([]); setPicked([]); setPickedModels([]); setPickedPrs([]); setPickedMachs([]); att.clear(); att.setNotice(null) },
  })
  /** A thread reference (dragged from the Sessions list, or resolved from a pasted chat link): `@title` in the box, the session's record rides the send. */
  const mentionSession = (id: string, title: string) => {
    if (id === s.id) return
    const token = sessionToken(title)
    setText((t) => `${t}${t && !/\s$/.test(t) ? ' ' : ''}@${token} `)
    setPicked((a) => (a.some((x) => x.id === id) ? a : [...a, { id, token }]))
    area.current?.focus()
  }
  const take = (list: FileList | File[] | null | undefined) => { const f = Array.from(list ?? []); if (f.length) void att.add(f) }
  const takeRef = useRef(take); takeRef.current = take
  useEffect(() => { const held = () => takeRef.current(takeHeld(s.id)); held(); return on('code-add-files', (d) => { const r = d as { sessionId: string; files: File[] }; if (r.sessionId === s.id) { takeRef.current(r.files); held() } }) }, [s.id])
  const tooLong = promptLengthError(text)
  const [dismissed, setDismissed] = useState<string>()
  const ghost = showSuggestion(s, text, running) && s.suggestion !== dismissed ? s.suggestion! : undefined // the predicted next message, shown where the placeholder is
  const folderDialog = filesHere && !!window.desktop?.pickFolder
  const ctx = { session: s }
  const showStop = running && (unresponsive || (!text.trim() && !att.ids.length && !reviews.length)) // Codex-style: Stop takes the send button's place until something is typed (Enter still sends)
  const moreItems: MenuEntry[] = [
    ...(fastOk && s.live ? [{ label: `Speed \u00b7 ${s.fast ? 'Fast' : 'Standard'}`, sub: [{ label: t('Standard'), checked: !s.fast, onSelect: () => void tabApi.setModel(s.id, { fast: false }).catch((e) => setGit({ text: errText(e), error: true })) }, { label: t('Fast'), checked: !!s.fast, onSelect: () => void tabApi.setModel(s.id, { fast: true }).catch((e) => setGit({ text: errText(e), error: true })) }] } satisfies MenuEntry] : []),
    ...(compactChip ? [{ label: compactLabel(s.context?.tokens ?? 0), checked: compactFirst, desc: t('Compact the conversation before the next send'), onSelect: () => setCompactFirst((v) => !v) } satisfies MenuEntry] : []),
    ...(stripOn && sctx.d ? ['sep' as const, { label: `Host \u00b7 ${s.machineLabel ?? sctx.d.machine}`, disabled: true, onSelect: () => undefined } satisfies MenuEntry, { label: `Workspace \u00b7 ${workspaceLabel(s, sctx.d.worktree)}`, disabled: true, onSelect: () => undefined } satisfies MenuEntry] : []),
  ]
  const extra = composerActions.filter((a) => a.show?.(ctx) ?? true).sort((a, b) => (a.order ?? 50) - (b.order ?? 50))
  const hasMenu = folderDialog || extra.length > 0
  return (
    <>
    <ComposerShell
      ref={shell} className="ct-composer" barClass="ct-bar" dragging={dragging} data-testid="ct-composer" data-toast-clear onDragOver={(e) => { if (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes(TREE_FILE) || e.dataTransfer.types.includes(SESSION_DRAG)) { e.preventDefault(); setDragging(true) } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false) }} onDrop={(e) => { setDragging(false); const sid = e.dataTransfer.getData(SESSION_DRAG); if (sid) { e.preventDefault(); mentionSession(sid, e.dataTransfer.getData(SESSION_TITLE) || 'session'); return } const tree = treeMentions(e.dataTransfer.getData(TREE_FILES), e.dataTransfer.getData(TREE_FILE)); if (tree) { e.preventDefault(); setText((t) => `${t}${t && !/\s$/.test(t) ? ' ' : ''}${tree} `); area.current?.focus(); return } if (!e.dataTransfer.files.length) return; e.preventDefault(); const drop = splitDrop(e.dataTransfer.items, (f) => window.desktop?.pathForFile?.(f) ?? ''); if (!drop.dirs.length) return take(e.dataTransfer.files); addFolders(drop.dirs); take(drop.files) }}
      top={<>
      {open && <Picker rows={rows} active={pick} onPick={choose} label={dollar || expand ? t('Skills') : hash ? t('Pull requests') : at ? t('Files, sessions and models') : t('Commands')} testid={at || hash ? 'ct-files' : 'ct-slash'} />}
      {git && <p className={`ct-att-notice${git.error ? ' error-text' : ''}`} role={git.error ? 'alert' : 'status'} data-testid="ct-git-line">{git.text}</p>}
      {dictOn && <DictateStatus target={dictId} />}
      {pasted.chips}
      <SkillChips variant="code" chips={chipSkills} load={async (n) => (await codeApi.skillBody(n, s.scratch ? undefined : s.repoId, s.engine)).body} />
      <AttachStrip items={att.items} onRemove={att.remove} sessionId={s.id} />
      <ReviewChips s={s} items={reviews} busy={att.busy} onSend={() => void go()} />
      {att.notice && <p className="error-text ct-att-notice" role="alert" data-testid="ct-attach-notice">{att.notice}</p>}
      {tooLong && <p className="error-text ct-att-notice" role="alert" data-testid="ct-too-long">{tooLong}</p>}
      </>}
      left={<>
        <Tip label={s.live ? t('Attach files') : t('This session has closed. Send a message to wake it, then attach.')}><Button ref={plusBtn} size="sm" variant="ghost" icon="plus" className="cshell-icon" aria-label={t('Attach files')} aria-haspopup={hasMenu ? 'menu' : undefined} aria-expanded={hasMenu ? plusOpen : undefined} disabled={!s.live} onClick={() => (hasMenu ? setPlusOpen((o) => !o) : pickFile.current?.click())} /></Tip>
        {plusOpen && <Menu anchor={plusBtn} side="top" align="start" label={t('Add')} items={[{ label: t('Attach files…'), icon: 'attach', onSelect: () => pickFile.current?.click() }, ...(folderDialog ? [{ label: t('Folder…'), icon: 'folder', onSelect: () => void window.desktop.pickFolder().then((p) => { if (p) addFolders([p]) }).catch(() => undefined) } satisfies MenuEntry] : []), ...extra.map((a): MenuEntry => ({ label: a.label, onSelect: () => void a.run(ctx) }))]} onClose={() => setPlusOpen(false)} />}
        {stash.button}
        {!narrow && compactChip && <Tip label={t('The prompt cache has lapsed, so this send re-reads the whole conversation. Compact first to shrink it.')}><Button size="sm" variant={compactFirst ? 'secondary' : 'ghost'} className="ct-chip" aria-pressed={compactFirst} data-testid="ct-compact" onClick={() => setCompactFirst((v) => !v)}>{compactLabel(s.context?.tokens ?? 0)}</Button></Tip>}
        {isClaude(s) && <CcChip s={s} onLine={(t, error) => setGit({ text: t, ...(error ? { error } : {}) })} />}
        {s.scratch && <Tip label={t('A fresh folder with no remote. Turn it into a project to keep it or push it.')}><span className="ct-chip">{t('Scratch folder')}</span></Tip>}
      </>}
      right={<>
        <PermissionChip s={s} open={modeOpen} setOpen={setModeOpen} />
        {narrow && moreItems.length > 0 && <><Tip label={t('More composer controls')}><Button ref={moreBtn} size="sm" variant="ghost" className="cshell-icon" aria-label={t('More composer controls')} aria-haspopup="menu" aria-expanded={moreOpen} data-testid="ct-more" onClick={() => setMoreOpen((o) => !o)}>{"\u2026"}</Button></Tip>
            {moreOpen && <Menu anchor={moreBtn} side="top" align="start" label={t('More composer controls')} items={moreItems} onClose={() => setMoreOpen(false)} />}</>}
        <ModelChip s={s} />
        <ContextDial context={s.context} />
      </>}
      send={<>
        {dictOn && <DictateButton target={dictId} />}
        {showStop ? <Button size="sm" variant={unresponsive ? 'danger' : 'secondary'} icon="stop" className="ct-stop cshell-send" data-testid="ct-stop" aria-label={unresponsive ? t('Force stop') : stopping ? t('Stopping') : t('Stop')} tip={unresponsive ? 'Force stop: end the session\u2019s process' : stopping ? 'Stopping\u2026' : 'Stop the current turn (Esc)'} loading={stopping && !unresponsive} onClick={unresponsive ? onEnd : onStop} /> :         <Button size="sm" variant="primary" icon="send" className="ct-send cshell-send" aria-label={running ? (limit || followUp(settings.followUpDefault, false) === 'queue' ? t('Queue') : t('Send after the current step')) : t('Send')} tip={running ? (limit ? 'Queue until the limit lifts' : followUpHint(followUp(settings.followUpDefault, false), mac, !enterSends(settings.sendShortcut, false, text))) : compactChip && compactFirst ? 'Compact, then send' : undefined} disabled={(!text.trim() && !att.ids.length && !reviews.length) || att.busy || !!tooLong} onClick={() => void go()} />}
      </>}
    >
      <ComposerField
        ref={area} rich={useApp().settings.richComposer === true} surface="coding-composer" pickerOpen={open} dictating={() => dictOn && getDictation().target === dictId} agentId={s.agentId} ariaLabel="Message to the session" editing={editing !== null} value={text}
        placeholder={ghost ? `${visible(ghost)}  ⇥` : s.waiting?.kind === 'approval' && s.waiting.toolName !== 'ExitPlanMode' ? t('Enter declines and replies') : limit ? t('Queue a message for when the limit lifts') : s.waiting && s.waiting.kind !== 'resume' ? t('{engine} reads this after your answer', { engine: engineLabel(s) }) : running ? t('Message {engine}', { engine: engineLabel(s) }) : t('Ask anything. @ files, $ skills, / commands')}
        onText={(v, c) => { setText(v); setCaret(c); setHush(false) }}
        onCaret={setCaret}
        onPaste={(e) => { const link = parseThreadLink(e.clipboardData.getData('text/plain')); if (link) { e.preventDefault(); pasteThreadLink(s, link.sessionId, e.clipboardData.getData('text/plain').trim(), mentionSession, (x) => setText((t) => `${t}${t && !/\s$/.test(t) ? ' ' : ''}${x}`)); return } const chat = chatLinkId(e.clipboardData.getData('text/plain')); if (chat) { e.preventDefault(); void tabApi.files(s.id, '', chat).then((r) => { const o = r.sessions?.[0]; if (o) mentionSession(o.id, o.title); else att.setNotice('No session of this repo for that chat link.') }).catch((er) => att.setNotice(errText(er))); return } const rv = pastedReview(e); if (rv) { e.preventDefault(); addReview(s.id, rv); return } const f = Array.from(e.clipboardData.files); if (f.length) { e.preventDefault(); take(f); return } if (pasted.paste(e, pasteInline.current) || !s.live) return; const long = pastedTextFile(e.clipboardData.getData('text/plain'), text, pasteInline.current, settings.largePasteAttach !== false); if (long) { e.preventDefault(); take([long]) } }}
        onKeyDown={(e) => {
          const dk = dictOn ? dictateShortcut(e, mac, getDictation().target === dictId) : null
          if (dk) { e.preventDefault(); emit(dk === 'toggle' ? 'dictate-toggle' : 'dictate-cancel', dictId); return }
          if (stash.onKeyDown(e)) return
          pasteInline.current = (e.key === 'v' || e.key === 'V') && e.shiftKey && (mac ? e.metaKey : e.ctrlKey)
          if (open && rows.length) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length); return }
            if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); choose(pick); return }
          }
          if (e.key.toLowerCase() === 'z' && !e.shiftKey && (mac ? e.metaKey : e.ctrlKey) && !text && undoReview(s.id)) { e.preventDefault(); return } // Undo in the empty box brings back the chip you just removed
          if (open && e.key === 'Escape') { e.preventDefault(); setHush(true); return }
          if (ghost && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !e.nativeEvent.isComposing) {
            if (e.key === 'Tab' || e.key === 'ArrowRight') { e.preventDefault(); setText(ghost); requestAnimationFrame(() => { area.current?.setSelectionRange(ghost.length, ghost.length); setCaret(ghost.length) }); return }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDismissed(ghost); return }
          }
          if (e.key === 'ArrowUp' && !text && !att.ids.length && editLast && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !e.nativeEvent.isComposing) { e.preventDefault(); editLast(); return } // like Claude Code: pull the newest waiting message back
          if (history && !att.ids.length && !reviews.length && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !e.nativeEvent.isComposing) {
            const r = recallKey(e.key, text, caret, history(), recall.current)
            if (r) { e.preventDefault(); recall.current = r; setText(r.text); setHush(true); const m = mentionsOf(s.id, r.text); setRefs(m.refs); setPicked(m.picked); setPickedMachs(m.pickedMachs); setPickedModels(m.pickedModels); setPickedPrs(m.pickedPrs); requestAnimationFrame(() => { area.current?.setSelectionRange(r.text.length, r.text.length); setCaret(r.text.length) }); return }
          }
          if (e.key === 'Escape' && editing !== null && !e.nativeEvent.isComposing) { e.preventDefault(); const orig = editing; setEditing(null); setText(''); att.clear(); void onSend(orig.text, false, { ...(orig.hold ? { hold: true } : {}), ...(orig.attachments ? { attachments: orig.attachments.map((a) => a.id) } : {}) }); return } // cancel the edit: the original goes back in line
          if (e.key === 'Escape' && running && !e.nativeEvent.isComposing && !stopping) { e.preventDefault(); onStop?.(); return } // Claude Code's Esc: interrupt the turn (the text stays)
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            const mod = e.metaKey || e.ctrlKey
            if (mod && !e.shiftKey && !text.trim() && !att.ids.length) { e.preventDefault(); if ((running || s.queuePaused) && (queued ?? 0) > 0) onSendQueued?.(); return } // Claude Code's chat:sendNow with nothing typed: flush what is queued; nothing to do while idle
            const act = enterAction(e, settings.sendShortcut, text)
            if (act === 'newline') return
            e.preventDefault()
            // Idle there is no opposite: ⌘Enter keeps opening the next session, unless it is what sends.
            void go(act === 'opposite', !!sessionVariant(e, mac, !!running) && (e.altKey || act === 'opposite'))
          } }}
      />
      {scratchDlg?.kind === 'project' && <TurnIntoProjectDialog s={s} name={scratchDlg.name} onClose={() => setScratchDlg(null)} onDone={(line) => { setGit({ text: line }); emit('code:update', { sessionId: s.id }) }} />}
      {scratchDlg?.kind === 'discard' && <DeleteScratchDialog s={s} onClose={() => setScratchDlg(null)} onDone={() => emit('code:update', { sessionId: s.id })} />}
      {continueOpen && <ContinueDialog s={s} onClose={() => setContinueOpen(false)} onDone={(_e, id) => { setContinueOpen(false); if (id) openSession(id, s.agentId, s.title) }} />}
      <input ref={pickFile} type="file" multiple hidden data-testid="ct-file-input" onChange={(e) => { take(e.target.files); e.target.value = '' }} />
    </ComposerShell>
    {stripOn && <ComposerContext s={s} ctx={sctx} narrow={narrow} onMove={() => setContinueOpen(true)} />}
    </>
  )
}
