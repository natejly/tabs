import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { forPlatform } from '../../../shared/platformWords'
import { projectEngineOn, type CodeEngineId, codeCommands, rankSkills, skillAt, skillForEngine, decidesSentence, effectiveWorkspace, isPlainFolder, PLAIN_NOTE, defaultCodeMode, permissionLabel, filterCommands, planPrompt, resolveCommand, reviewPrompt, slashQuery, stepOfAutonomy, stepOfMode, type Agent, type CodeCommand, type CodeConfig, type CodeSetupView, type CodeEngineView, type CodeMode, type CodeProjectRepos, type CodeRepo, type Effort, type PermissionStep } from '@tabs/protocol'
import { errText } from '../api'
import { revalidateStartCoding, startConfig, startEngines } from '../lib/startCoding'
import { useCell } from '../lib/swrCell'
import { useApp } from '../context'
import { confirmCodeMode } from '../lib/codeMode'
import { codeModeEntries } from '../lib/composerMode'
import { codeApi } from '../plugins/claude-code/api'
import { EnvPicker } from '../plugins/claude-code/EnvPicker'
import { hereMachineId, useFolderPicker } from '../plugins/claude-code/FolderBrowser'
import { useCodeMachines, useFilesHere } from '../plugins/claude-code/useCodeMachines'
import { AUTO_MACHINE, chooseMachine, forPicker, reposOn, serverMachineId } from '../lib/codeMachines'
import { tabApi } from '../plugins/claude-code/tab/api'
import { AttachStrip, mentionAt, Picker, useAttach, type AttachIo, type Row } from '../plugins/claude-code/tab/ComposerExtras'
import { enterSends, folderPathText, promptLengthError } from '../lib/composerPrefs'
import { enterAction } from '../plugins/claude-code/tab/enterAction'
import { pastedTextFile } from '../plugins/claude-code/tab/largePaste'
import { startEngineId } from '../lib/startEngine'
import { useEngineCommands } from '../plugins/claude-code/tab/useCommands'
import { askConfirm, Button, Popover, Tip } from '../ui'
import { Menu, type MenuEntry } from '../ui/Menu'
import { consumeComposerFocus, emit, on } from '../lib/bus'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { fieldInput, fieldKeyDown, useAttachControllers, useFieldExtensions } from '../lib/fieldExtensions'
import { DictateButton, DictateStatus, useDictateInsert, useDictationOn } from './DictateButton'
import { dictateShortcut, getDictation } from '../lib/dictation'
import { ComposerShell } from './ComposerShell'
import { Icon, type IconName } from './icons'
import { AddProjectDialog, type AddProjectMode } from './AddProjectDialog'
import { CcOptionsToggle, CcStartOptions, checkCc, EMPTY_CC, toCcOptions, useCcCaps, type CcForm } from './CcStartOptions'
import { scoped } from '../lib/workspace'
import { chordOf, effective } from '../../../shared/keybindings'
import { groupName, samePick, startVariant, toggleExtra, type Pick } from '../lib/sendVariants'
import { showToast } from '../lib/toast'
import { linkRepo, linkText, takeStartLink, type StartLink } from '../lib/startLink'
import type { OpenItem } from '../lib/stage'
import { t } from '../../../shared/i18n'
import '../plugins/claude-code/tab/tab.css'
import { engineIn, modelName, modelRows, type ModelRow } from '../plugins/claude-code/modelNames'
import { ProviderLogo } from './ProviderLogo'
import './modelpicker.css'
import './newtabcoding.css'
import './ccstartoptions.css'

/** The dictation host inserts into whoever listens for this id, so the chat's own composer never also takes the words. */
const DICTATE_ID = 'code-start'
const KEY = 'boathouse.newtab.coding'
const ADD = '__add__'
const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
const SCRATCH = 'scratch' // the server's SCRATCH_REPO: coding in a fresh folder with no project
/** An effort the engine offers at start (Claude Code: low to max). */
type StartEffort = NonNullable<CodeEngineView['efforts']>[number]
interface Prefs { repoId?: string; /** The computer last chosen (also kept on the server). */ machineId?: string; engine?: string; /** The Bot whose box the engine was picked in (or primed for): any other Bot starts on its own configured engine. */ engineBot?: string; mode?: CodeMode; models?: Record<string, string>; efforts?: Record<string, StartEffort> }
// "Act on its own" and Skip permissions are never remembered: every start that wants them asks again (a trusted project defaults to Act without it).
const clean = (p: Prefs): Prefs => (p.mode === 'act' ? { ...p, mode: undefined } : p)
const load = (): Prefs => { try { return clean(JSON.parse(localStorage.getItem(scoped(KEY)) ?? '{}') as Prefs) } catch { return {} } }
const keep = (p: Prefs): void => { try { localStorage.setItem(scoped(KEY), JSON.stringify(clean(p))) } catch { /* private window: the choices just are not remembered */ } }
/** `/clear` in a session: set the start box up with that session's repo, engine, model and (non-Skip) mode, to type the next prompt into. */
let primedWt: string | undefined // a worktree path to start in, taken by the next box that lists the project's worktrees
export function primeStartBox(o: { repoId: string; engine: string; botId?: string; model?: string; mode?: PermissionStep; worktree?: string }): void {
  primedWt = o.worktree
  const p = load()
  keep({ ...p, repoId: o.repoId, engine: o.engine, engineBot: o.botId, ...(o.mode ? { mode: o.mode } : {}), models: { ...p.models, ...(o.model ? { [o.engine]: o.model } : {}) } })
}
/** ⌘K > "New session in <project>": the start box opens on that project (or the scratch folder, `scratch`). */
export const pickStartRepo = (repoId: string): void => keep({ ...load(), repoId })
const DRAFT_KEY = 'boathouse.start-draft'
const WORKSPACES = [{ value: 'current', get label() { return t('Current checkout') } }, { value: 'new', get label() { return t('New worktree') } }]
/** A fresh id the start page's files are staged under (the server's STAGE pattern). */
const newStage = (): string => `st-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')}`
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
const CC_FIX = 'Fix the Claude Code options first'
/** The last list each other computer gave (this window's session): the box opens on it and refreshes in place. */
const awayEngines = new Map<string, CodeEngineView[]>()

/** A quiet chip above the card: a label, a down chevron, and a menu. `name` is the accessible name. */
function CtxChip({ text, name, icon, items, side = 'bottom' }: { text: string; name: string; icon?: IconName; items: MenuEntry[]; side?: 'bottom' | 'top' }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  return (
    <>
      <Button ref={btn} variant="ghost" size="sm" className={`ncs-ctx${open ? ' on' : ''}`} aria-label={name} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {icon && <Icon name={icon} size={14} />}<span className="truncate">{text}</span><Icon name="chevronDown" size={11} />
      </Button>
      {open && <Menu anchor={btn} side={side} align="start" label={name} items={items} onClose={() => setOpen(false)} />}
    </>
  )
}

/** The round + under the card's left edge: things to add that a start can take (a file or project mention, a command, a Bot to work alongside). Files are staged until the session starts. */
function PlusMenu({ items, className = '' }: { items: MenuEntry[]; /** `cshell-icon`, with the round glass class the shell adds. */ className?: string }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  return (
    <>
      <Button ref={btn} variant="ghost" size="sm" icon="plus" className={`${className} ncs-plus${open ? ' on' : ''}`} aria-label={t('Add context or options')} aria-haspopup="menu" aria-expanded={open} tip="Add context or options" onClick={() => setOpen((o) => !o)} />
      {open && <Menu anchor={btn} side="bottom" align="start" label={t('Add')} items={items} onClose={() => setOpen(false)} />}
    </>
  )
}

/** One list of models in the chat composer's picker card (modelpicker.css), whichever engine runs them; an engine with efforts adds that row. The trigger is the session composer's: the maker's logo, the model, the effort. */
function EnginePicker({ engines, engine, model, effort, open, setOpen, onPick, onEffort, onSetup, extras, onExtra }: { extras: readonly Pick[]; onExtra(engine: CodeEngineId, model: string): void; engines: CodeEngineView[]; engine: CodeEngineView; model: string | undefined; effort: StartEffort | undefined; open: boolean; setOpen(v: boolean): void; onPick(engine: string, model: string): void; onEffort(e: StartEffort | undefined): void; onSetup(): void }) {
  const [q, setQ] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const uid = useId()
  const needle = q.trim().toLowerCase()
  const every = useMemo(() => modelRows(engines, engine.id), [engines, engine.id])
  const rows = every.filter((m) => !needle || m.name.toLowerCase().includes(needle) || m.id.toLowerCase().includes(needle))
  const more = engines.some((e) => !e.ready)
  const toggle = () => { setQ(''); setOpen(!open) }
  const pick = (m: ModelRow) => { onPick(m.engine, m.id); setOpen(false) }
  const isOn = (m: ModelRow) => (m.engine === engine.id && m.id === model) || extras.some((x) => samePick(x, { engine: m.engine as CodeEngineId, model: m.id }))
  const act = (m: ModelRow, also: boolean) => (also ? onExtra(m.engine as CodeEngineId, m.id) : pick(m))
  const name = modelName(engine, model, engine.models)
  const label = `${name}${effort ? ` · ${cap(effort)}` : ''}${extras.length ? ` and ${extras.length} more` : ''}`
  return (
    <span className="mp">
      <Tip label={label} side="top">
        <Button ref={trigger} variant="ghost" size="sm" className={`mp-trigger cshell-txt cshell-model ncs-engine${open ? ' on' : ''}`} aria-label={`Model: ${label}`} aria-haspopup="dialog" aria-expanded={open} onClick={toggle}>
          <ProviderLogo model={model ?? 'default'} engine={engine.id} size={14} fallback={<Icon name="code" size={14} />} />
          <span className="mp-name truncate">{name}</span>
          {effort && <span className="ct-model-eff">{cap(effort)}</span>}
          {!!extras.length && <span className="ct-model-eff" data-testid="ncs-extras">+{extras.length}</span>}
        </Button>
      </Tip>
      {open && (
        <Popover anchor={trigger} onClose={() => setOpen(false)} side="bottom" align="end" role="dialog" label={t('Choose the model')} className="mp-card ncs-sheet">
          <div className="mp-main">
            {every.length > 6 && <input data-autofocus type="search" className="mp-search" placeholder={t('Search models')} aria-label={t('Search models')} value={q} onChange={(e) => setQ(e.target.value)} />}
            <div id={`${uid}-list`} className="mp-list" role="listbox" aria-label={t('Models')}>
              {rows.map((m) => (
                <div key={`${m.engine}:${m.id}`} role="option" aria-selected={isOn(m)} data-engine={m.engine} className="mp-opt" tabIndex={0} title={t('Shift-click to also send the same prompt to this model')} onClick={(e) => act(m, e.shiftKey)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(m, e.shiftKey) } }}>
                  <ProviderLogo model={m.id} engine={m.engine} size={16} fallback={<Icon name="code" size={16} />} />
                  <span className="mp-opt-name">{m.name}</span>{m.via && <span className="mp-def">{t('via {engine}', { engine: m.via })}</span>}
                  {isOn(m) && <Icon name="check" size={14} />}
                </div>
              ))}
              {!rows.length && <p className="mp-none">{t('No models match.')}</p>}
            </div>
            {!!engine.efforts?.length && (
              <div className="ncs-effort" role="group" aria-label={t('Thinking effort')}>
                <span className="ncs-effort-k">{t('Effort')}</span>
                {[undefined, ...engine.efforts].map((e) => <Button key={e ?? 'default'} size="sm" variant="ghost" className={`ncs-effort-b${effort === e ? ' on' : ''}`} aria-pressed={effort === e} onClick={() => onEffort(e)}>{e ? cap(e) : t('Default')}</Button>)}
              </div>
            )}
          </div>
          <div className="mp-foot"><span>{t('Set for this session')}</span>{more && <Button size="sm" variant="ghost" onClick={() => { setOpen(false); onSetup() }}>{t('Set up more models')}</Button>}</div>
        </Popover>
      )}
    </span>
  )
}

/** The mode chip in the session composer's look (folds into "…" when narrow): the three levels and Skip permissions, which is red on the chip while it is on. */
function ModeChip({ mode, open, setOpen, onMode }: { mode: CodeMode; open: boolean; setOpen(v: boolean): void; onMode(m: CodeMode): void }) {
  const anchor = useRef<HTMLElement | null>(null)
  const label = permissionLabel(mode)
  const skip = mode === 'skip'
  const from = (e: { currentTarget: HTMLElement }) => { anchor.current = e.currentTarget; setOpen(!open) }
  return (
    <>
      <Button variant="ghost" size="sm" className={`mode-chip cshell-txt cshell-perm${skip ? ' full' : ''}${open ? ' on' : ''}`} aria-label={`Mode: ${label}`} aria-haspopup="menu" aria-expanded={open} onClick={from}>{skip && <Icon name="warn" size={14} />}<span className="mode-text">{label}</span></Button>
      <Button variant="ghost" size="sm" className={`mode-more cshell-txt cshell-perm${skip ? ' full' : ''}${open ? ' on' : ''}`} aria-label={`More: ${label}`} aria-haspopup="menu" aria-expanded={open} onClick={from}><Icon name={skip ? 'warn' : 'moreH'} size={14} /></Button>
      {open && <Menu anchor={anchor as React.RefObject<HTMLElement>} side="bottom" align="end" label={t('Permissions')} items={codeModeEntries(mode, onMode)} onClose={() => setOpen(false)} />}
    </>
  )
}

type Mention = { kind: 'repo'; id: string; label: string } | { kind: 'file'; path: string }

/**
 * The coding start page's composer, in the Sessions panel (the file and `ncs-*` ids keep their New tab names). A context row (project, where it runs), the card
 * (`/` for commands and skills, `@` for files and projects, engine + model + effort, mode), and `/plan` for plan-first. Enter starts the session through the owner-only start route.
 */
export function NewTabCoding({ agent, headline = false, onStarted }: { agent: Agent; /** The start screen: the question over the box, naming the project. */ headline?: boolean; onStarted(item: OpenItem): void }) {
  const { settings, navigate, agents } = useApp()
  const pluginsOn = useDesktopPlugins().enabled
  // Engines, folders and computers come from the shared cache (lib/startCoding.ts): the box renders at once from what the app prefetched, and updates in place when the quiet refresh differs.
  const cfgC = useCell(startConfig)
  const engC = useCell(startEngines)
  const [remoteTick, setRemoteTick] = useState(0) // a refused start: ask the computer again
  const cfg = cfgC.value ?? (cfgC.error ? ({ repos: [] } as unknown as CodeConfig) : null)
  const serverEngines = engC.value ?? (engC.error ? [] : null)
  const setCfg = startConfig.set
  const [prefs, setPrefs] = useState<Prefs>(load)
  const [picked, setPicked] = useState<CodeMode | undefined>() // this box's own pick; a repo change drops it so a trusted project can default to Act
  const [pickedWs, setWorkspace] = useState<'new' | 'current' | undefined>(undefined) // undefined = the engine's own default
  const [pickedWt, setPickedWt] = useState<string | undefined>(undefined) // an existing worktree's path: start there instead of making one
  const [wts, setWts] = useState<{ path: string; branch?: string }[]>([])
  const [withBot, setWithBot] = useState('none') // "With: <Bot>": nobody unless the owner picks one; not remembered
  const [text, setText] = useState(() => { try { return localStorage.getItem(scoped(DRAFT_KEY)) ?? '' } catch { return '' } }) // a draft survives switching away; a start clears it
  useEffect(() => { try { if (text) localStorage.setItem(scoped(DRAFT_KEY), text.slice(0, 120_000)); else localStorage.removeItem(scoped(DRAFT_KEY)) } catch { /* private window: no draft kept */ } }, [text])
  const [caret, setCaret] = useState(0)
  const [plan, setPlan] = useState(false)
  const [extras, setExtras] = useState<Pick[]>([]) // shift-clicked models: the same prompt goes to each, in its own session
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [pick, setPick] = useState(0)
  const [hush, setHush] = useState(false)
  const [files, setFiles] = useState<string[] | null>(null)
  const [modeOpen, setModeOpen] = useState(false)
  const [engineOpen, setEngineOpen] = useState(false)
  const [cc, setCc] = useState<CcForm>(EMPTY_CC) // Claude Code's own options for this start: never remembered, a start clears them
  const [ccOpen, setCcOpen] = useState(false)
  const ccId = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const dictOn = useDictationOn()
  const fx = useFieldExtensions({ surface: 'coding-composer', kind: 'textarea', pickerOpen: () => pickerOpen, dictating: () => dictOn && getDictation().target === DICTATE_ID })
  useAttachControllers(fx.textarea, box)
  useDictateInsert(DICTATE_ID, box, (v, c) => { setText(v); setCaret(c); requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(c, c) }) })
  const pickFile = useRef<HTMLInputElement>(null)
  const pasteInline = useRef(false) // ⌘/Ctrl+Shift+V pastes a long text inline
  const stage = useRef(newStage()) // the start page has no session id yet: files are uploaded under this one and the start request names it
  const io = useMemo<AttachIo>(() => ({ upload: (f) => tabApi.stageUpload(stage.current, f), unattach: (id) => tabApi.stageRemove(stage.current, id) }), [])
  const env = useCodeMachines()
  const [here, setHere] = useState<string | undefined>()
  useEffect(() => { let dead = false; void hereMachineId().then((id) => { if (!dead) setHere(id) }); return () => { dead = true } }, [])
  const [pickedMachine, setPickedMachine] = useState<string | undefined>() // this box's own pick; otherwise the computer this app is on, so a folder is chosen there
  const [listOn, setListOn] = useState(false) // the owner's ranked list is on: Auto is what the box opens with
  useEffect(() => { let dead = false; void codeApi.placement().then((p) => { if (!dead) setListOn(p.placement.on) }).catch(() => undefined); return () => { dead = true } }, [])
  const machineId = env.machines.length ? chooseMachine(env.machines, pickedMachine === AUTO_MACHINE ? undefined : pickedMachine, env.defaultId, here) : undefined // none listed (an older server): every repo, no machine sent
  const machine = env.machines.find((m) => m.id === machineId)
  const away = !!machine && !machine.server // another computer: its own CLIs, and the folder itself (no worktree is made there)
  const awayId = away ? machine.id : undefined
  // Another computer has its own engines (what it can run and whether its CLI is there): asked of it, never read from this server's cached list. The server's own list stays the app-load prefetch.
  const [theirs, setTheirs] = useState<{ id: string; list: CodeEngineView[] } | null>(() => (awayId && awayEngines.get(awayId) ? { id: awayId, list: awayEngines.get(awayId)! } : null))
  useEffect(() => {
    if (!awayId) { setTheirs(null); return }
    let dead = false
    const cached = awayEngines.get(awayId)
    setTheirs(cached ? { id: awayId, list: cached } : null)
    void codeApi.engines(awayId).then((list) => { awayEngines.set(awayId, list); if (!dead) setTheirs({ id: awayId, list }) }).catch(() => undefined) // not answered: Claude Code only, below
    return () => { dead = true }
  }, [awayId, remoteTick])
  const engines = useMemo(() => (awayId ? (theirs?.id === awayId ? theirs.list : (serverEngines ?? []).filter((e) => e.id === 'claude-code')) : serverEngines), [awayId, theirs, serverEngines]) // until it answers (or when it cannot): Claude Code, which runs there as is
  const repos = cfg ? forPicker(machineId ? reposOn(cfg.repos, machineId, env.machines) : cfg.repos) : null
  const folder = useFolderPicker(machine)
  const filesHere = useFilesHere(machineId)
  const addPath = (p: string | null) => { if (!p) return; setText((t) => `${t}${t && !/\s$/.test(t) ? ' ' : ''}${folderPathText([p])} `); box.current?.focus() }
  useEffect(() => { void revalidateStartCoding() }, [])
  const loadErr = (!cfgC.value && cfgC.error) || (!engC.value && engC.error) || null
  useEffect(() => { if (loadErr) setErr(loadErr) }, [loadErr])
  // The box takes focus when asked for (⌘T > "Start a coding task…"), not on every panel open. `want` survives the engines loading.
  const want = useRef(false)
  const focusBox = useCallback(() => { want.current = true; if (box.current) { box.current.focus(); want.current = false } }, [])
  useEffect(() => { if (consumeComposerFocus()) want.current = true; return on('code-compose', () => { setPrefs(load()); consumeComposerFocus(); focusBox() }) }, [focusBox])
  useEffect(() => { if (repos && engines && want.current) focusBox() }, [repos, engines, focusBox])
  const repoIdNow = prefs.repoId === SCRATCH ? undefined : (repos?.find((r) => r.id === prefs.repoId) ?? repos?.[0])?.id
  useEffect(() => { // the repo's other worktrees (the first row is the checkout itself): offered under Workspace
    setPickedWt(undefined); setWts([])
    if (!repoIdNow) return
    let live = true
    void codeApi.worktrees(repoIdNow).then((l) => { if (live) { setWts(l.slice(1)); if (primedWt && l.some((w) => w.path === primedWt)) { setPickedWt(primedWt); primedWt = undefined } } }).catch(() => undefined)
    return () => { live = false }
  }, [repoIdNow])
  const scratch = (prefs.repoId === SCRATCH || repos?.length === 0) && (!machine || machine.server) // a scratch folder is made on the server's computer
  const repo: CodeRepo | undefined = scratch ? undefined : repos?.find((r) => r.id === prefs.repoId) ?? repos?.[0]
  const ready = useMemo(() => (engines ?? []).filter((e) => e.ready && projectEngineOn(repo?.defaults, e.id as CodeEngineId)), [engines, repo]) // an engine this project switched off is not offered
  const engine = ready.find((e) => e.id === startEngineId(ready.map((e) => e.id), agent, prefs))
  const plain = isPlainFolder(repo) // not a git folder: no worktree to make, so it always works in place
  const ccOn = engine?.id === 'claude-code'
  const ccErrs = useMemo(() => (ccOn ? checkCc(cc) : {}), [ccOn, cc])
  const ccBad = Object.keys(ccErrs).length > 0
  const continuing = ccOn && cc.continueLatest && !scratch // the latest conversation lives in the checkout itself (the server refuses a new worktree)
  // A project that covers several repositories (Settings > Projects > Repositories) can hold a worktree task even when its folder is not a repository itself.
  const [multi, setMulti] = useState<CodeProjectRepos | null>(null)
  const [pickedRepos, setPickedRepos] = useState<string[] | undefined>(undefined) // undefined = the project's default selection
  useEffect(() => {
    setMulti(null); setPickedRepos(undefined)
    if (!repoIdNow || away) return
    let live = true
    void codeApi.repositories(repoIdNow).then((v) => { if (live) setMulti(v) }).catch(() => undefined)
    return () => { live = false }
  }, [repoIdNow, away])
  const covered = multi?.repos.filter((x) => !x.primary && !x.ignored) ?? []
  const isMulti = covered.length > 0
  const chosenRepos = pickedRepos ?? covered.filter((x) => x.selected).map((x) => x.path)
  const plainOnly = plain && !isMulti
  const wantWs = continuing ? 'current' : pickedWs ?? repo?.defaults?.workspace ?? engine?.defaultWorkspace ?? 'current'
  const workspace = away ? 'current' : isMulti ? wantWs : effectiveWorkspace(repo, wantWs)
  const existingWt = away || continuing ? undefined : wts.find((w) => w.path === pickedWt)
  const canSwitch = !scratch && !plainOnly && !away && !continuing
  useEffect(() => { // Mod+Shift+X: flip New worktree / Current checkout, leaving an existing-worktree pick for the chip
    const rules = settings.keybindings ?? []
    const onKey = (e: KeyboardEvent): void => {
      if (!canSwitch || chordOf(e, MAC) !== effective(rules).wsmode?.key) return
      e.preventDefault(); setPickedWt(undefined); setWorkspace(workspace === 'new' ? 'current' : 'new')
    }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [canSwitch, workspace, settings.keybindings])
  const [pickedBase, setBase] = useState<string | undefined>(undefined) // a branch to start the new worktree from; undefined = the project's base
  const [refs, setRefs] = useState<string[]>([])
  const [setupId, setSetupId] = useState<string | null>(null) // the start in flight: its worktree setup is polled and can be cancelled
  const [setup, setSetup] = useState<CodeSetupView | null>(null)
  useEffect(() => { setBase(undefined); setRefs([]); if (!repoIdNow) return; let live = true; void codeApi.repoRefs(repoIdNow).then((r) => { if (live) setRefs(r) }).catch(() => undefined); return () => { live = false } }, [repoIdNow])
  useEffect(() => {
    if (!setupId) { setSetup(null); return }
    const t = setInterval(() => void codeApi.setupView(setupId).then((v) => { if (v) setSetup(v) }).catch(() => undefined), 500)
    return () => clearInterval(t)
  }, [setupId])
  const listed = useMemo(() => (engines ?? []).map((e) => engineIn(e, repo?.path)), [engines, repo?.path]) // Default is what this project runs
  const lastModel = engine ? prefs.models?.[engine.id] : undefined
  const [modelTouched, setModelTouched] = useState(false) // a model picked in this box beats the project's default
  const projModel = engine?.id === 'claude-code' && !modelTouched ? repo?.defaults?.model : undefined
  const model = engine ? (engine.models.find((m) => m.id === projModel) ?? engine.models.find((m) => m.id === lastModel) ?? engine.models.find((m) => m.isDefault) ?? engine.models[0])?.id : undefined
  const effortPref = engine ? prefs.efforts?.[engine.id] : undefined
  const effort = engine?.efforts?.includes(effortPref as StartEffort) ? effortPref : undefined
  const global = stepOfAutonomy(settings.autonomy)
  // The owner's default wins; else what it was. "Ask first" with the Coding setting that accepts edits is Auto-accept edits, so it is called that.
  const mode: CodeMode = picked ?? cfg?.defaultMode ?? defaultCodeMode(repo, prefs.mode ?? (global === 'ask' && (cfg?.permissions?.mode ?? 'auto') === 'auto' ? 'edits' : global))
  const att = useAttach({ id: 'start', engine: engine?.id, live: true }, io)
  const take = (list: FileList | File[] | null | undefined) => { const f = Array.from(list ?? []); if (f.length) void att.add(f) }
  const set = (p: Partial<Prefs>) => setPrefs((c) => { const n = { ...c, ...p }; keep(n); return n })
  // "No Repo" is a folder made on the server's computer: when another computer is the one chosen, move to the server instead of leaving the box unable to start.
  const serverId = serverMachineId(env.machines)
  useEffect(() => { if (prefs.repoId === SCRATCH && away && serverId) setPickedMachine(serverId) }, [prefs.repoId, away, serverId])
  const home = agents.find((a) => a.isMain) ?? agents.find((a) => a.kind === 'bot')
  const repoKey = scratch ? SCRATCH : repo?.id
  useEffect(() => { setPicked(undefined); setModelTouched(false) }, [repoKey])
  const [link, setLink] = useState<StartLink>()
  useEffect(() => { const take = () => { const l = takeStartLink(); if (l) setLink(l) }; take(); return on('code-compose', take) }, [])
  useEffect(() => { // after the reset above, so a link's model beats the project's default
    if (!link || !repos || !engine) return
    const named = link.repo ? linkRepo(repos, link.repo) : undefined
    if (named && named.id !== repoKey) { set({ repoId: named.id }); return } // again once the box is on that project
    if (link.repo && !named) showToast(t('The link names a project that is not here. Pick one.'))
    if (link.model && engine.models.some((m) => m.id === link.model)) { setModelTouched(true); set({ models: { ...prefs.models, [engine.id]: link.model } }) }
    else if (link.model) showToast(t('The link names a model this engine does not list. The model is unchanged.'))
    setText((cur) => linkText(cur, link)); setLink(undefined)
  }, [link, repoKey, !!repos, engine?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const caps = useCcCaps(scratch ? undefined : repo?.id, ccOn && ccOpen)
  useEffect(() => setCc((f) => (f.agent || f.outputStyle || f.tools.length ? { ...f, agent: '', outputStyle: '', tools: [] } : f)), [repoKey]) // picked from the last folder's lists: the new folder's may differ
  useEffect(() => { if (!ccBad || !ccOn) setErr((e) => (e === CC_FIX ? null : e)) }, [ccBad, ccOn])

  const addRepo = useCallback(async () => {
    const p = await folder.pick()
    if (!p) return
    try { const out = await codeApi.addRepo(p, machineId); setCfg(out); set({ repoId: out.repoId }); setErr(null) } catch (e) { setErr(errText(e)) }
  }, [folder.pick, machineId]) // eslint-disable-line react-hooks/exhaustive-deps -- set only reads state through setPrefs
  const [dlg, setDlg] = useState<AddProjectMode | null>(null)
  const initGit = async (r: CodeRepo) => { try { setCfg(await codeApi.initRepo(r.id)); setErr(null) } catch (e) { setErr(errText(e)) } }
  // Folders dropped from the OS become projects (the server's own computer only); files fall through to attachments.
  const dropFolders = (e: React.DragEvent): File[] => {
    const rest: File[] = []
    Array.from(e.dataTransfer.items).forEach((it) => {
      const f = it.getAsFile(); if (!f) return
      const dir = it.webkitGetAsEntry?.()?.isDirectory ? window.desktop.pathForFile(f) : ''
      if (!dir) { rest.push(f); return }
      codeApi.addRepo(dir).then((out) => { setCfg(out); set({ repoId: out.repoId }); setErr(null) }).catch((x) => setErr(errText(x)))
    })
    return rest
  }
  const trust = async (r: CodeRepo) => {
    if (!r.trusted && !(await askConfirm({ title: `Trust ${r.label}?`, body: 'Sessions you start in this project begin in Auto: they run without asking, except sending as you, payments, force pushes and saved secrets. You can change a session\'s mode any time, or turn this off here or in Settings.', confirmLabel: t('Trust') }))) return
    if (!cfg) return
    try { setCfg(await codeApi.putConfig({ ...cfg, repos: cfg.repos.map((x) => (x.id === r.id ? { ...x, trusted: !x.trusted } : x)) })); setErr(null) } catch (e) { setErr(errText(e)) }
  }
  const pickMode = async (m: CodeMode) => {
    if (!(await confirmCodeMode(mode, m, cfg?.defaultMode === 'skip'))) return
    setPicked(m)
    if (m !== 'skip') set({ mode: m }) // Skip is for this box only, never remembered
  }

  // "/" commands and skills, "@" files and projects (the session box's own Picker)
  const found = useEngineCommands(repo?.id, engine?.id)
  const all = useMemo(() => codeCommands(engine?.id, 'start', found), [engine?.id, found])
  const at = hush ? undefined : mentionAt(text, caret)
  const dollar = hush || at ? undefined : skillAt(text, caret) // the skill picker
  const dollarHits = dollar ? rankSkills(found, dollar.query, settings.disabledSkills ?? []) : []
  const sq = hush || at || dollar ? undefined : slashQuery(text)
  const cmds = sq !== undefined ? filterCommands(all, sq) : []
  useEffect(() => {
    if (!at || !repo) { setFiles(null); return }
    let dead = false
    const t = setTimeout(() => void codeApi.repoFiles(repo.id, at.query).then((f) => { if (!dead) setFiles(f) }).catch(() => { if (!dead) setFiles([]) }), 120)
    return () => { dead = true; clearTimeout(t) }
  }, [at?.query, !!at, repo?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- `at` is derived from the two it names
  const mentions: Mention[] = useMemo(() => {
    if (!at) return []
    const q = at.query.toLowerCase()
    return [...(repos ?? []).filter((r) => r.label.toLowerCase().includes(q) && r.id !== repo?.id).slice(0, 5).map((r): Mention => ({ kind: 'repo', id: r.id, label: r.label })), ...(files ?? []).map((f): Mention => ({ kind: 'file', path: f }))]
  }, [at, repos, files, repo?.id])
  const rows: Row[] = dollar ? dollarHits.map((c) => ({ key: `skill:${c.name}`, label: `$${c.name}`, desc: c.desc })) : at ? mentions.map((m) => (m.kind === 'repo' ? { key: `repo:${m.id}`, label: `@${m.label}`, desc: t('Switch project') } : { key: m.path, label: m.path })) : cmds.map((c) => ({ key: c.name, label: `/${c.name}${c.arg ? ` ${c.arg}` : ''}`, desc: c.desc }))
  const pickerOpen = !!(dollar ? dollarHits.length : at ? mentions.length || files : cmds.length)
  useEffect(() => { setPick(0); setHush(false) }, [text])

  const tooLong = promptLengthError(text)
  const auto = env.machines.length > 1 && !!repo && !scratch && !existingWt && (pickedMachine ? pickedMachine === AUTO_MACHINE : listOn)
  const can = !tooLong && (!!text.trim() || !att.ids.length) && (!!repo || scratch) && !!engine && !busy && !att.busy // an empty box opens the folder idle; files need words to ride
  const go = async (override?: string, confirm = false, background = false) => {
    const body = skillForEngine((override ?? text).trim(), engine?.id, found.filter((f) => f.source === 'skill').map((f) => f.name))
    if (promptLengthError(body) || (!body && att.ids.length) || (!repo && !scratch) || !engine || busy || att.busy) return
    if (ccOn && ccBad) { setCcOpen(true); setErr(CC_FIX); return }
    const ccOpts = ccOn ? toCcOptions(cc) : undefined
    setBusy(true); setErr(null)
    const sid = crypto.randomUUID()
    setSetupId(sid)
    try {
      const once = (eng: CodeEngineId, mdl: string | undefined, decides: boolean | undefined, stg: string | undefined) => codeApi.start({ repoId: repo?.id ?? SCRATCH, ...(auto ? { machineId: AUTO_MACHINE } : machineId ? { machineId } : {}), ...(scratch ? { scratch: true } : {}), engine: eng, ...(mdl ? { model: mdl } : {}), ...(effort && eng === engine.id ? { effort } : {}), ...(ccOpts && eng === engine.id ? { cc: ccOpts } : {}), ...(!decides ? { mode } : {}), ...(scratch ? {} : existingWt ? { workspace: 'current' as const, worktreePath: existingWt.path } : { workspace }), ...(!scratch && !existingWt && workspace === 'new' && isMulti ? { repos: chosenRepos } : {}), ...(body ? { prompt: plan && override === undefined ? planPrompt(body) : body } : {}),...(withBot !== 'none' ? { botId: withBot } : {}), ...(stg && att.ids.length ? { stage: stg, attachments: att.ids } : {}), ...(confirm ? { confirm } : {}) })
      const r = await once(engine.id, model, engine.decides, stage.current)
      const others = extras.filter((x) => !samePick(x, { engine: engine.id, model }))
      if (others.length) { // the same prompt to each picked model, each its own session (and worktree); the lot shown as one group in the sidebar. Files ride with the first session only.
        const rest = await Promise.allSettled(others.map((x) => { const e = (engines ?? []).find((y) => y.id === x.engine); return once(x.engine, x.model, e?.decides, undefined) }))
        const ids = [r.id, ...rest.flatMap((x) => (x.status === 'fulfilled' ? [x.value.id] : []))]
        try { const g = await codeApi.createGroup(groupName(body), 'blue'); await Promise.all(ids.map((id) => codeApi.setGroup(id, g.id))) } catch { /* the sessions run; only the grouping is missing */ }
        const failed = rest.length + 1 - ids.length
        if (failed) showToast(`${failed} of ${rest.length + 1} models did not start`)
        setExtras([])
      }
      set({ repoId: repo?.id ?? SCRATCH, engine: engine.id, models: { ...prefs.models, ...(model ? { [engine.id]: model } : {}) } })
      try { localStorage.removeItem(scoped(DRAFT_KEY)) } catch { /* no draft kept */ } // onStarted can take this box off the page before the effect sees the empty text
      if (background) showToast(`Started ${r.title ?? 'a session'} in the background`, { action: { label: t('Open'), run: () => onStarted({ kind: 'code', ref: r.id, botId: r.agentId, title: r.title }) } }) // the box stays, ready for the next prompt
      else onStarted({ kind: 'code', ref: r.id, botId: r.agentId, title: r.title })
      setSetupId(null); setText(''); setPlan(false); setBusy(false); att.clear(); att.setNotice(null); stage.current = newStage() // the files went with the session
      setCc(EMPTY_CC); setCcOpen(false) // like Plan first, the options were for that start
    } catch (e) { setSetupId(null); setErr(errText(e)); setBusy(false); void revalidateStartCoding(true); setRemoteTick((t) => t + 1) } // a refused start (an engine that is no longer ready) also means the list shown was old: refresh it now
  }
  /** One command, from the menu or typed whole. Tabs' own act here; the engine's own and skills start the session with `/<name> args` as its first message. */
  const run = async (c: CodeCommand, arg: string, typed: string): Promise<void> => {
    if (c.action === 'model') { setEngineOpen(true); setText('') }
    else if (c.action === 'mode') { setModeOpen(true); setText('') }
    else if (c.action === 'plan') { setPlan((p) => !p || !!arg); setText(arg) }
    else if (c.action === 'review') await go(reviewPrompt(arg))
    else if (c.action === 'help') { setText('/'); setCaret(1); focusBox() } // the menu is the list: every command with its line
    else if (c.action === 'send') await go(typed)
    else if (c.action === 'skill') { setText(`$${c.name} `); setCaret(c.name.length + 2); focusBox() }
  }
  const choose = (i: number) => {
    if (dollar) {
      const k = dollarHits[i]
      if (!k) return
      const word = `$${k.name}`, c = dollar.start + word.length + 1
      setText(`${text.slice(0, dollar.start)}${word} ${text.slice(caret)}`)
      requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(c, c); setCaret(c) })
      return
    }
    if (at) {
      const m = mentions[i]
      if (!m) return
      if (m.kind === 'repo') { set({ repoId: m.id }); setText(`${text.slice(0, at.start)}${text.slice(caret)}`.trimStart()); setFiles(null); requestAnimationFrame(() => box.current?.focus()); return }
      const next = `${text.slice(0, at.start)}@${m.path} ${text.slice(caret)}`, c = at.start + m.path.length + 2
      setText(next); setFiles(null); requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(c, c); setCaret(c) })
      return
    }
    const c = cmds[i]
    if (!c) return
    if (!c.arg) { setText(''); void run(c, '', `/${c.name}`); return }
    setText(`/${c.name} `); setCaret(c.name.length + 2); requestAnimationFrame(() => box.current?.focus())
  }
  const submit = (background = false) => {
    const cmd = resolveCommand(text, all)
    if (cmd) void run(cmd.cmd, cmd.arg, text.trim()); else void go(undefined, false, background)
  }
  const insertAt = (ch: '@' | '/') => {
    const el = box.current
    const pre = ch === '/' ? '' : text.slice(0, caret), next = ch === '/' ? '/' : `${pre}${pre && !/\s$/.test(pre) ? ' ' : ''}@${text.slice(caret)}`
    setText(next); setHush(false)
    requestAnimationFrame(() => { el?.focus(); const c = ch === '/' ? 1 : next.length - text.slice(caret).length; el?.setSelectionRange(c, c); setCaret(c) })
  }

  if (!repos || !engines || (!env.loaded && !env.err)) return <p className="ncs-note" role="status">{t('Checking your coding engines…')}</p>
  if (!ready.length) return (
    <div className="ncs-empty" data-testid="ncs-empty">
      <p>{t('Set up Claude Code or Codex in Settings > Coding agents')}</p>
      <Button onClick={() => navigate('settings:coding')}>{t('Open Settings')}</Button>
      {err && <p className="error-text" role="alert">{err}</p>}
    </div>
  )
  const bots = agents.filter((a) => a.kind === 'bot' && a.id !== home?.id)
  const lowMem = !!err && /start anyway/.test(err)
  const repoItems: MenuEntry[] = [
    { label: t('No Repo'), desc: away ? t('A scratch folder on the server, no project') : t('A scratch folder, no project'), checked: scratch, onSelect: () => set({ repoId: SCRATCH }) } satisfies MenuEntry,
    ...repos.map((r): MenuEntry => ({ label: r.label, ...(isPlainFolder(r) ? { desc: t('Not a git folder') } : {}), checked: !scratch && r.id === repo?.id, onSelect: () => set({ repoId: r.id }) })),
    'sep',
    { label: t('Choose a folder…'), icon: 'plus', onSelect: () => void addRepo() },
    ...(!machine || machine.server ? [
      { label: t('Clone from URL…'), onSelect: () => setDlg('clone') } satisfies MenuEntry,
      { label: t('New project…'), desc: t('A git folder with a README and first commit'), onSelect: () => setDlg('create') } satisfies MenuEntry,
      ...(repo && !scratch ? [isPlainFolder(repo) ? { label: t('Initialize Git'), desc: `In ${repo.label}`, onSelect: () => void initGit(repo) } satisfies MenuEntry : { label: t('Publish to GitHub…'), desc: `Create a repository for ${repo.label}`, onSelect: () => setDlg('publish') } satisfies MenuEntry] : []),
    ] : []),
    ...(repo ? ['sep' as const, { label: t('Trust this project'), desc: t('New sessions here start at Act on its own'), checked: !!repo.trusted, onSelect: () => void trust(repo) } satisfies MenuEntry] : []),
  ]
  const whereItems: MenuEntry[] = scratch
    ? [{ label: t('Scratch folder'), desc: t('A fresh folder of its own, no worktree'), checked: true, onSelect: () => undefined }]
    : away ? [{ label: t('Current folder'), desc: `Runs in the folder itself on ${machine.label}: a worktree is made on the server only`, checked: true, onSelect: () => undefined }]
    : plainOnly ? [{ label: t('Current folder'), desc: PLAIN_NOTE, checked: true, onSelect: () => undefined }] // a plain folder has no worktree option
    : continuing ? [{ label: t('Current checkout'), desc: t('Continuing the most recent conversation runs where it was'), checked: true, onSelect: () => undefined }]
    : [...WORKSPACES.map((w): MenuEntry => ({ label: w.label, desc: w.value === 'new' ? 'A fresh git worktree off the base branch' : 'Start in the repo folder; Claude Code makes its own worktree to edit', checked: !existingWt && w.value === workspace, onSelect: () => { setPickedWt(undefined); setWorkspace(w.value as 'new' | 'current') } })),
      ...(wts.length ? ['sep' as const, ...wts.map((w): MenuEntry => ({ label: w.branch ? `On ${w.branch}` : `In ${w.path.split('/').pop()}`, desc: `The existing worktree ${w.path}`, checked: existingWt?.path === w.path, onSelect: () => setPickedWt(w.path) }))] : [])]
  const where = scratch ? 'Scratch folder' : plainOnly ? 'Current folder' : existingWt ? (existingWt.branch ? `On ${existingWt.branch}` : 'Existing worktree') : WORKSPACES.find((w) => w.value === workspace)!.label
  const computers = env.machines.length > 1 // one computer: there is nothing to pick
  const plusItems: MenuEntry[] = [
    { label: t('Attach files…'), icon: 'attach', onSelect: () => pickFile.current?.click() },
    ...(filesHere && window.desktop.pickFolder ? [{ label: t('Folder…'), desc: t('Add its path to the request'), icon: 'folder', onSelect: () => void window.desktop.pickFolder().then(addPath).catch(() => undefined) } satisfies MenuEntry] : []),
    { label: t('Mention a file or project'), shortcut: '@', onSelect: () => insertAt('@') },
    { label: t('Commands and skills'), shortcut: '/', onSelect: () => insertAt('/') },
    'sep',
    { label: t('With a Bot'), icon: 'bot', sub: [{ label: t('Nobody'), checked: withBot === 'none', onSelect: () => setWithBot('none') }, ...bots.map((a): MenuEntry => ({ label: a.name, checked: withBot === a.id, onSelect: () => setWithBot(a.id) }))] },
  ]
  const hasContent = !!text.trim()
  return (
    <div className="ncs" data-testid="ncs" onKeyDown={(e) => { if (!e.metaKey && !e.ctrlKey) e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); (e.target as HTMLElement).blur() } }}>
      {headline && <h2 className="ncs-headline" data-testid="ncs-headline">{scratch || !repo ? t('What should we build?') : t('What should we build in {v0}?', { v0: repo.label })}</h2>}
      <div className="ncs-context">
        <CtxChip name={`Project: ${scratch ? 'No Repo' : repo?.label ?? 'No Repo'}`} text={scratch || !repo ? 'No Repo' : repo.label} items={repoItems} />
        <CtxChip icon="folder" name={`Workspace: ${where}`} text={where} items={whereItems} />
        {!scratch && !plain && !away && !existingWt && !continuing && workspace === 'new' && refs.length > 0 && (
          <CtxChip name={`Base branch: ${pickedBase ?? repo?.base ?? 'project default'}`} text={pickedBase ?? repo?.base ?? 'default'} items={[{ label: `Project default${repo?.base ? ` (${repo.base})` : ''}`, desc: t('The base set for this project'), checked: !pickedBase, onSelect: () => setBase(undefined) }, 'sep' as const, ...refs.slice(0, 40).map((r): MenuEntry => ({ label: r, checked: pickedBase === r, onSelect: () => setBase(r) }))]} />
        )}
        {!scratch && !away && !existingWt && !continuing && workspace === 'new' && isMulti && (
          <CtxChip icon="folder" name={`Repositories: ${chosenRepos.length} of ${covered.length}`} text={`${chosenRepos.length} of ${covered.length} repositories`} items={covered.map((x): MenuEntry => ({ label: x.name, desc: x.empty ? 'No commits yet: cannot get a worktree' : x.inside ? 'Inside the project' : x.path, checked: chosenRepos.includes(x.path), disabled: !!x.empty, keepOpen: true, onSelect: () => setPickedRepos(chosenRepos.includes(x.path) ? chosenRepos.filter((p) => p !== x.path) : [...chosenRepos, x.path]) }))} />
        )}
        {plan && <Button variant="ghost" size="sm" className="ncs-ctx on" data-testid="ncs-plan" aria-label={t('Plan first is on. Turn off')} tip={t('Plan first, then wait for your approval. Click to turn off')} onClick={() => setPlan(false)}>{t('Plan first')}<Icon name="x" size={11} /></Button>}
        {withBot !== 'none' && <span className="ncs-with" data-testid="ncs-with">{t('With {v0}', { v0: bots.find((a) => a.id === withBot)?.name ?? 'a Bot' })}</span>}
        <span className="grow" />
        {computers && <EnvPicker machines={env.machines} auto value={auto ? AUTO_MACHINE : machineId} onChange={(id) => { if (id === AUTO_MACHINE) return setPickedMachine(id); if (prefs.repoId === SCRATCH && id !== serverId) set({ repoId: undefined }); setPickedMachine(id); void codeApi.setMachine(id).catch(() => undefined) }} />}
      </div>
      <ComposerShell className="ncs-card" barClass="ncs-bar" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }} onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); const files = !machine || machine.server ? dropFolders(e) : Array.from(e.dataTransfer.files); if (files.length) take(files) }}
        top={<>
        {folder.dialog}
        {dlg && <AddProjectDialog mode={dlg} repoId={repo?.id} onClose={() => setDlg(null)} onDone={(out) => { setDlg(null); if (out) { setCfg(out); set({ repoId: out.repoId }) } setErr(null) }} />}
        {pickerOpen && <Picker rows={rows} active={pick} onPick={choose} label={dollar ? t('Skills') : at ? t('Files and projects') : t('Commands')} testid={at ? 'ncs-files' : 'ncs-slash'} />}
        {dictOn && <DictateStatus target={DICTATE_ID} />}
        <AttachStrip items={att.items} onRemove={att.remove} />
        {att.notice && <p className="error-text ct-att-notice" role="alert" data-testid="ct-attach-notice">{att.notice}</p>}
        {tooLong && <p className="error-text ct-att-notice" role="alert" data-testid="ct-too-long">{tooLong}</p>}
        </>}
        left={<PlusMenu className="cshell-icon" items={plusItems} />}
        right={<>
          {engine?.decides
            ? <Tip label={decidesSentence(engine.label)} side="top"><Button variant="ghost" size="sm" className="cshell-txt cshell-perm ncs-decides" data-testid="ncs-decides" aria-label={t('Agent decides what to ask')}><span className="mode-text">{t('Agent decides')}</span></Button></Tip>
            : <ModeChip mode={mode} open={modeOpen} setOpen={setModeOpen} onMode={(m) => void pickMode(m)} />}
          {engine && <EnginePicker engines={listed} engine={engineIn(engine, repo?.path)} model={model} effort={effort} open={engineOpen} setOpen={setEngineOpen} onPick={(e, m) => { setModelTouched(true); set({ engine: e, engineBot: agent.id, models: { ...prefs.models, [e]: m } }) }} onEffort={(e) => set({ efforts: { ...prefs.efforts, [engine.id]: e as StartEffort } })} onSetup={() => navigate('settings:models')} extras={extras} onExtra={(e, m) => setExtras((x) => toggleExtra(x, { engine: engine.id, model }, { engine: e, model: m }))} />}
        </>}
        send={<>
          {dictOn && <DictateButton target={DICTATE_ID} disabled={busy} />}
          <Button size="sm" variant="primary" icon="send" className="cshell-send ncs-send" aria-label={t('Start coding session')} tip={hasContent ? forPlatform('Start (Enter). ⌘Enter starts in the background') : 'Open the folder, no prompt yet'} loading={busy} disabled={!can} onClick={() => submit()} />
        </>}>
        {(() => { const field = (
        <textarea ref={box} data-dictate aria-label={t('Coding request')} rows={2} value={text} placeholder={t('Ask anything. @ files, $ skills, / commands')} disabled={busy}
          onChange={(e) => { fieldInput(fx.textarea, e); setText(e.target.value); setCaret(e.target.selectionStart) }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={(e) => { const f = Array.from(e.clipboardData.files); const long = f.length ? null : pastedTextFile(e.clipboardData.getData('text/plain'), text, pasteInline.current, settings.largePasteAttach !== false); if (f.length || long) { e.preventDefault(); take(long ? [long] : f) } }}
          onKeyDown={(e) => {
            if (fieldKeyDown(fx.textarea, e)) return
            pasteInline.current = (e.key === 'v' || e.key === 'V') && e.shiftKey && (MAC ? e.metaKey : e.ctrlKey)
            const dk = dictOn ? dictateShortcut(e, /Mac|iPhone|iPad/.test(navigator.platform), getDictation().target === DICTATE_ID) : null
            if (dk) { e.preventDefault(); e.stopPropagation(); emit(dk === 'toggle' ? 'dictate-toggle' : 'dictate-cancel', DICTATE_ID); return }
            if (pickerOpen && rows.length) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length); return }
              if ((e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) || e.key === 'Tab') { e.preventDefault(); choose(pick); return }
            }
            if (pickerOpen && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setHush(true); return }
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { // the owner's send shortcut; ⌘ on top of what sends starts in the background
              const act = enterAction(e, settings.sendShortcut, text)
              if (act === 'newline') return
              e.preventDefault()
              if (hasContent) submit(act === 'opposite' && (!enterSends(settings.sendShortcut, false, text) || !!startVariant(e, MAC))) // Enter on an empty box does nothing; the button opens the folder idle
            }
          }} />
        ); return fx.wrap ? <div className="field-wrap">{field}{fx.textarea.map((c, i) => <Fragment key={i}>{c.overlay()}</Fragment>)}</div> : field })()}
        <input ref={pickFile} type="file" multiple hidden data-testid="ncs-file-input" onChange={(e) => { take(e.target.files); e.target.value = '' }} />
        {plain && !scratch && <p className="ncs-note" role="status" data-testid="ncs-plain">{PLAIN_NOTE}</p>}
        {engine?.decides && workspace === 'current' && !scratch && <p className="ncs-warn" role="status" data-testid="ncs-warn"><Icon name="warn" size={14} />{decidesSentence(engine.label)} {t('This runs in your current checkout.')}</p>}
        {busy && setup && !setup.finished && (
          <div className="ncs-setup row gap" role="status" data-testid="ncs-setup">
            <span className="grow"><b>{setup.stages.find((x) => x.state === 'running')?.label ?? t('Preparing')}</b> <span className="hint mono">{setup.tail ?? ''}</span> {setup.percent}%</span>
            <Button type="button" size="sm" variant="ghost" data-testid="ncs-setup-cancel" disabled={setup.cancelled} onClick={() => setupId && void codeApi.setupCancel(setupId).catch(() => undefined)}>{setup.cancelled ? t('Cancelling') : t('Cancel')}</Button>
          </div>
        )}
      </ComposerShell>
      {ccOn && <CcOptionsToggle open={ccOpen} onToggle={() => setCcOpen((o) => !o)} form={cc} errors={ccErrs} controls={ccId} />}
      {ccOn && ccOpen && <CcStartOptions id={ccId} value={cc} onChange={setCc} caps={caps.caps} capsErr={caps.err} errors={ccErrs} />}
      {continuing && <p className="ncs-note" role="status" data-testid="ncs-continue">{t('Continuing the most recent conversation: this runs in the current checkout.')}</p>}
      {err && <p className="error-text ncs-err" role="alert">{err}{lowMem && <> <Button size="sm" onClick={() => void go(undefined, true)}>{t('Start anyway')}</Button></>}</p>}
    </div>
  )
}
