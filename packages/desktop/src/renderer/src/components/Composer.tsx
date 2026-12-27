import { rankSkills, SETTINGS_PATHS, skillAt, skillExpandAt, skillTokens, type EngineCommand } from '@boathouse/protocol'
import { SkillChips } from './SkillChips'
import { skillBlurb, skillTitle } from '../lib/skillText'
import { ComposerField, type FieldHandle } from './composer/ComposerField'
import { enterSends, folderPathText, pasteBecomesFile, promptLengthError, recallStep, redirectsToComposer } from '../lib/composerPrefs'
import { isRemoteServer } from '../plugins/claude-code/FolderBrowser'
import type { AttachmentRef, Entry, ImageInput, MentionChip, UploadKind } from '@boathouse/protocol'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { api, errText } from '../api'
import { notifyError, useActivePanelItem, useApp } from '../context'
import { cardInView, revealCard } from '../lib/transcriptScroll'
import { ACT_ON_OWN_CONFIRMATION_COPY, chatStep, needsActConfirmation } from '@boathouse/protocol'
import { isModeCycleKey, modeLabel, modeOf, modePatch, nextMode, updateAgentOptimistic, SKIP_CONFIRM_COPY, type ComposerMode as Mode } from '../lib/composerMode'
import { enterSend, isApproveKey } from '../lib/choiceKeys'
import { COMMANDS, findCommand, isPlanKey, matchCommands, modelChoices, parseCommand, type PaneTab } from '../lib/commands'
import { consumeAttach, emit, on } from '../lib/bus'
import { fileBlob } from '../lib/delivered'
import { editQueued } from '../lib/queuedEdit'
import { setChatPrefs } from '../lib/chatPrefs'
import { attachPage, openPages, pageLabel, PAGE_MIME } from '../lib/pageAttach'
import { ComposerPageChip } from './PageChip'
import { usePastedSecrets } from './usePastedSecrets'
import { ComposerShell } from './ComposerShell'
import { PluginPanels } from './PluginSurfaces'
import { pageContextOf, setPageContext, usePageContext, type PageContext } from '../lib/pageContext'
import { useStage } from '../lib/stage'
import { takeDrop } from '../lib/railDrop'
import { chipState, dropFiles, hasLibraryDrag, retrying } from '../lib/drop'
import { FILE_MIME, unpackDrag } from '../lib/filetree'
import { imageFile, prepareImage, splitForMessage } from '../lib/image'
import { ImageAnnotator } from './ImageAnnotator'
import { applyMention, chipsFor, mentionOptions, mentionQuery, type MentionOption } from '../lib/mentions'
import { ACCEPT, checkUpload, displayName, fmtSize, kindOfName } from '../lib/uploads'
import { askConfirm, Avatar, Banner, Button, CrewAvatar, Popover, Tip } from '../ui'
import { ContextMenu, type MenuEntry } from '../ui/Menu'
import { ContextBar } from './ContextBar'
import { ComposerModel, type ComposerCtl } from './ComposerModel'
import { ComposerMode, modeItems } from './ComposerMode'
import './composer-fidelity.css'
import { modelOptions, useProviders } from './ModelSelect'

/** /model choices: the shared usable-model list, tagged with who pays. */
const asChoices = (o: ReturnType<typeof modelOptions>) => o.map((m) => ({ id: m.id, label: `${m.label} · ${m.tag}` }))
import { Icon } from './icons'
import { runMeetingCommand } from '../plugins/meetings/command'
import { showHelp } from '../lib/helpme'
import { composerButtons, isStopIntent, replayer, retryPayload, setOutboxDev, startOutboxReplay, surfaceError } from '../lib/chatSend'
import { addPending, dropPending, onPendingActions, outbox } from '../lib/pendingSends'
import { scoped } from '../lib/workspace'
import type { OutboxEntry } from '../lib/outbox'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { DictateStatus, useDictateInsert, useDictationOn } from './DictateButton'
import { dictateShortcut, getDictation } from '../lib/dictation'
import { useViewActive } from './KeepAlive'
import { useGlass } from '../lib/glass'
import { showToast } from '../lib/toast'
import { getDraft, onDraftReplaced, setDraft, subscribeDrafts } from '../lib/composerDrafts'
import { useComposerStash } from './ComposerStash'
import { t } from '../../../shared/i18n'

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
/** A document chip: uploads the moment it is added (POST /api/attachments); the prompt then carries only its id. */
interface Doc { key: string; name: string; size: number; kind: UploadKind; progress: number; file: File; ref?: AttachmentRef; error?: string }
type Payload = { text: string; images: ImageInput[]; docs: Doc[]; mentions: MentionChip[]; replyTo?: string; messageId: string; queue: boolean; /** The page chip as sent: its text goes up as one more attachment at send time (marked as untrusted web content). */ page?: PageContext }
const ICON: Record<UploadKind, 'file' | 'sheet'> = { pdf: 'file', docx: 'file', xlsx: 'sheet', pptx: 'file', csv: 'sheet', image: 'file', text: 'file', other: 'file' }

type Item = { key: string; left: ReactNode; right: string; lead?: ReactNode; pick(run: boolean): void }
const NATIVE_AUTOSIZE = typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')

export function Composer({ history, queuedTail, agentId, crewId, isCrew, ctxTick, agentName, busy, waiting, halted, onNewChat, onPane, onPending, above }: {
  /** The owner's earlier prompts in this chat, newest first: Up / Down in an empty box walks them. */
  history?: string[]
  /** The newest waiting message the owner can take back (Up arrow in an empty box edits it). */
  queuedTail?: Entry
  /** Rendered first in the floating wrap, so it sits above the composer instead of under it. */
  above?: ReactNode
  agentId: string
  /** The crew whose thread this is (@everyone is offered there). */
  crewId?: string
  /** `agentId` is a crew id. */
  isCrew?: boolean
  ctxTick: number
  agentName: string
  busy: boolean
  /** An approval card is waiting on the owner: a reply skips it. */
  waiting: boolean
  halted: boolean
  /** Fires as the send leaves the composer, before the server answers. */
  onPending?: (pending: boolean) => void
  onNewChat(): void
  onPane(tab: PaneTab): void
}) {
  const { agents, crews, devMode, setEditor, openBeside, refreshAgents, patchAgent, view, page, settings, openInLibrary } = useApp()
  const pluginsOn = useDesktopPlugins().enabled
  const glass = useGlass()
  const inCrew = crewId ?? (isCrew ? agentId : undefined)
  // Prewarm is per Bot; a crew thread's id is not an agent (the server 404s it).
  const warm = () => { if (!isCrew) api.prewarm(agentId) }
  const viewing = useActivePanelItem(agentId)
  const pageCtx = usePageContext(agentId)
  const wb = useStage()
  const pages = openPages(wb)
  const plusBtn = useRef<HTMLButtonElement>(null)
  const modelCtl = useRef<ComposerCtl | null>(null), ctxCtl = useRef<ComposerCtl | null>(null)
  const [attachMenu, setAttachMenu] = useState<{ x: number; y: number } | null>(null)
  const [text, setText] = useState(() => getDraft(agentId))
  const [images, setImages] = useState<ImageInput[]>([])
  const [docs, setDocs] = useState<Doc[]>([])
  const [attachErr, setAttachErr] = useState<string | null>(null)
  const [annotate, setAnnotate] = useState<number | null>(null) // index of the attached picture being drawn on
  const [preparing, setPreparing] = useState(0)
  const dropped = useRef(new Set<string>()) // chips removed while still uploading
  const pasteInline = useRef(false)
  const addToText = (t: string) => setText((x) => (x && !/\s$/.test(x) ? `${x} ${t}` : x + t))
  const pasted = usePastedSecrets({ enabled: settings.secretPasteGuard !== false, addToText, onError: (m) => setError(m) })
  const inflight = useRef(0) // sends in flight; a steered send waits on the server's triage, and Enter must not be swallowed meanwhile
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const area = useRef<FieldHandle>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  // The wrap is height:0 and floats over the transcript; chat-fidelity.css paints an opaque backing as tall as the form plus its footer row.
  useLayoutEffect(() => {
    const w = wrap.current, chat = w?.closest<HTMLElement>('.chat')
    if (!w || !chat) return
    const form = w.querySelector('form.composer')
    const set = () => {
      const f = w.querySelector('form.composer')
      if (!f) return
      const card = [...chat.querySelectorAll<HTMLElement>('.approval:not(.resolved)')].at(-1)
      const was = !!card && cardInView(card)
      // Anything docked above the form (the plan, the chat rules, a banner) floats over the transcript: its height pads the transcript too, and a transcript that was at the bottom stays there. The first one is the topmost.
      const tr = chat.querySelector<HTMLElement>('.transcript'), dock = w.querySelector<HTMLElement>('[data-chat-dock]')
      const top = (el: Element) => el.getBoundingClientRect().top, line = w.querySelector('[data-gutter]') // a line in the free strip over the form (components/BackgroundWork): it comes and goes without moving the transcript, so its own height is not counted
      const dh = dock ? Math.round(top(f) - top(dock) + parseFloat(getComputedStyle(dock).marginTop || '0') - (line ? top(line.nextElementSibling ?? f) - top(line) : 0)) : 0
      const pinned = !!tr && tr.scrollHeight - tr.scrollTop - tr.clientHeight < 48
      const changed = chat.style.getPropertyValue('--dock-h') !== `${Math.max(0, dh)}px`
      chat.style.setProperty('--dock-h', `${Math.max(0, dh)}px`)
      chat.style.setProperty('--composer-h', `${Math.max(0, Math.round(chat.getBoundingClientRect().bottom - f.getBoundingClientRect().top))}px`)
      if (tr && pinned && changed) tr.scrollTop = tr.scrollHeight
      if (card && was) revealCard(card) // a taller draft grows the composer over a card that was in view: keep Approve clear of it
    }
    const ro = new ResizeObserver(() => requestAnimationFrame(set))
    ro.observe(chat)
    if (form) ro.observe(form)
    const meta = w.querySelector('.composer-meta'); if (meta) ro.observe(meta)
    const mo = new MutationObserver(() => { for (const d of w.querySelectorAll('[data-chat-dock]')) ro.observe(d); requestAnimationFrame(set) }); mo.observe(w, { childList: true }) // each mounts and unmounts on its own
    set()
    return () => { ro.disconnect(); mo.disconnect(); chat.style.removeProperty('--composer-h'); chat.style.removeProperty('--dock-h') }
  }, [isCrew])
  const [idx, setIdx] = useState(0)
  const [closed, setClosed] = useState(false)
  const [armed, setArmed] = useState<string | null>(null)
  const setToast = (m: string) => showToast(m, { ms: 2500 }) // same corner and wording as before: it is not anchored to the composer
  const [chips, setChips] = useState<MentionChip[]>([])
  const [caret, setCaret] = useState(0)
  const pendingCaret = useRef<number | null>(null)
  const dictOn = useDictationOn() && !isCrew
  useDictateInsert(agentId, area, (v, c) => { pendingCaret.current = c; setText(v) })
  const last = useRef<(Payload & { queue: boolean }) | null>(null)
  const recall = useRef({ at: -1, draft: '' }) // ArrowUp history: where the walk is, and the draft typed before it began
  const walk = (dir: 'up' | 'down'): boolean => {
    const h = history ?? [], r = recall.current
    const walking = r.at >= 0 && text === h[r.at]
    if (!walking) { if (dir === 'down' || text) return false; recall.current = { at: -1, draft: '' } }
    const step = recallStep(h, walking ? r.at : -1, dir, recall.current.draft)
    if (!step) return walking
    recall.current = { at: step.at, draft: recall.current.draft }
    setText(step.text); pendingCaret.current = step.text.length
    return true
  }
  const [reply, setReply] = useState<{ entryId: string; quote: string } | null>(null)
  useEffect(() => on('reply-to', (d) => { const r = d as { agentId: string; entryId: string; quote: string }; if (r.agentId === agentId) { setReply({ entryId: r.entryId, quote: r.quote }); if (active.current) area.current?.focus() } }), [agentId])
  useEffect(() => on('composer-add-image', (d) => { const r = d as { agentId: string; image: ImageInput }; if (r.agentId === agentId) setImages((cur) => [...cur, r.image]) }), [agentId])
  useEffect(() => on('composer-append', (d) => { const r = d as { agentId: string; text: string }; if (r.agentId !== agentId) return; const t = (area.current?.value ?? '').replace(/\s+$/, ''); const next = t ? `${t}\n\n${r.text}` : r.text; pendingCaret.current = next.length; setText(next); area.current?.focus() }), [agentId])
  useEffect(() => on('composer-add-files', (d) => { const r = d as { agentId: string; files: File[] }; if (r.agentId === agentId) void add.current(r.files) }), [agentId])
  useEffect(() => on('focus-composer', () => { if (active.current) area.current?.focus() }), [])
  // Edit a waiting message: the server has withdrawn it, its words come back here; saving sends it again (at the end of what is waiting); Esc sends the original back unchanged.
  const [editing, setEditing] = useState<{ text: string; images: ImageInput[] } | null>(null)
  const [resend, setResend] = useState(0)
  useEffect(() => on('edit-queued', (d) => { const r = d as { agentId: string; text: string; images: ImageInput[] }; if (r.agentId !== agentId) return; setEditing({ text: r.text, images: r.images }); setText(r.text); setImages(r.images); area.current?.focus() }), [agentId])
  const editUp = (): boolean => { if (!queuedTail) return false; void editQueued(queuedTail).then((err) => { if (err) setError(err) }); return true }
  useEffect(() => on('prefill', (t) => {
    if (!active.current) return
    if (typeof t === 'string') { setText(t); area.current?.focus() }
    else if (t && typeof (t as { text?: unknown }).text === 'string') { const n = (t as { text: string }).text; setText((cur) => (cur.trim() ? `${cur.replace(/\s+$/, '')}\n\n${n}` : n)); area.current?.focus() } // from a link: kept after what is already typed
  }), [])
  useEffect(() => on('quote-text', (d) => {
    const r = d as { agentId: string; text: string; ask?: string }
    if (r.agentId !== agentId) return
    // Every line is quoted, whatever ends it: the words may come from a web page or an email, and must not read as the owner's own.
    const q = `${r.text.trim().split(/\r\n|[\r\n\u2028\u2029]/).map((l) => `> ${l}`).join('\n')}\n\n${r.ask ?? ''}`
    const next = (area.current?.value ?? '').replace(/\s+$/, '')
    const t = next ? `${next}\n\n${q}` : q
    pendingCaret.current = t.length; setText(t); area.current?.focus()
  }), [agentId])
  useEffect(() => setReply(null), [agentId])
  // Drafts follow the chat: save on every edit, load the other chat's draft on a switch.
  const draftOwner = useRef(agentId)
  useEffect(() => {
    if (draftOwner.current !== agentId) { draftOwner.current = agentId; setText(getDraft(agentId)); return }
    setDraft(agentId, text)
  }, [agentId, text])
  useLayoutEffect(() => onDraftReplaced(agentId, (from, to) => setText((t) => (t === from ? to : t))), [agentId]) // discarded or brought back from a list; layout: registered before a list mounting with it expires drafts
  // The same chat in another window (a pop-out) changed the draft: show it, unless this window is the one being typed in.
  useEffect(() => subscribeDrafts(() => { const d = getDraft(agentId); if (!document.hasFocus()) setText((t) => (t === d ? t : d)) }), [agentId])

  const active = useRef(true)
  const viewActive = useViewActive()
  active.current = viewActive // a kept-alive chat that is hidden takes no focus, prefill or drops
  useEffect(() => { if (active.current) area.current?.focus() }, [agentId, viewActive])
  useEffect(() => { if (!viewActive) setAttachMenu(null) }, [viewActive])
  useEffect(() => { setIdx(0); setClosed(false) }, [text])

  // Slash commands: popup while typing "/name" (no space yet); unknown names fall through to a plain message on a second Enter.
  const typing = /^\/[\w-]*$/.test(text)
  const matches = typing ? matchCommands(text.slice(1), devMode, settings) : []
  const parsed = parseCommand(text)
  const found = parsed ? findCommand(parsed.name, devMode, settings) : undefined
  const cmd = found
  const unknown = !!parsed && !cmd && matches.length === 0
  // "/model <typed>": autocomplete from the server's real model list (connected providers only).
  const { list: providers } = useProviders()
  const allModels = asChoices(modelOptions(providers ?? []))
  const modelArg = /^\/model\s+(\S*)$/i.exec(text)
  const choices = modelArg ? modelChoices(allModels, modelArg[1]!) : []
  // "/name <typed>" for a plugin command that offers choices (a known set, so a pick list)
  const argMatch = /^\/([\w-]+)\s+([\s\S]*)$/.exec(text)
  const argCmd = argMatch && !modelArg ? findCommand(argMatch[1]!.toLowerCase(), devMode, settings) : undefined
  const [, bumpArgs] = useState(0)
  useEffect(() => { void argCmd?.prepare?.().then(() => bumpArgs((n) => n + 1)) }, [argCmd])
  const argChoices = argCmd?.complete ? argCmd.complete(argMatch![2]!.trim()) : []
  const [skills, setSkills] = useState<{ name: string; description: string }[]>([])
  const botSkills = agents.find((x) => x.id === agentId)?.skills
  const dq = !isCrew && !typing ? skillAt(text, caret) : undefined // the skill picker
  const xq = !isCrew && !typing && !dq ? skillExpandAt(text, caret) : undefined // `:name` pastes a skill's instructions
  const skillMenu = !!(dq || xq)
  const hiddenSkills = settings.disabledSkills ?? []
  useEffect(() => { // fetched when the owner first types "/" or "$", then kept for this Bot
    if ((!typing && !skillMenu) || isCrew || (typing && settings.slashSkills === false) || !botSkills?.length) return
    void api.skills().then((all) => setSkills(all.filter((k) => botSkills.includes(k.name)))).catch(() => {})
  }, [typing, skillMenu, isCrew, botSkills?.join(','), settings.slashSkills]) // eslint-disable-line react-hooks/exhaustive-deps
  const skillLine = (d: string) => devMode ? d : skillBlurb(d)
  const asFound: EngineCommand[] = skills.map((k) => ({ name: k.name, desc: k.description, source: 'skill', scope: 'user' }))
  const dollarItems: Item[] = dq ? rankSkills(asFound, dq.query, hiddenSkills).map((k) => ({ key: `dollar-${k.name}`, left: `$${k.name}`, right: skillLine(k.desc), pick: () => {
    const word = `$${k.name}`, c = dq.start + word.length + 1
    setText(`${text.slice(0, dq.start)}${word} ${text.slice(caret)}`); pendingCaret.current = c; setCaret(c); area.current?.focus()
  } })) : xq ? asFound.filter((k) => !hiddenSkills.includes(k.name) && k.name.toLowerCase().startsWith(xq.query.toLowerCase())).slice(0, 20).map((k) => ({ key: `expand-${k.name}`, left: `:${k.name}`, right: `Paste its instructions: ${skillLine(k.desc)}`, pick: () => {
    const from = xq.start, to = caret
    void api.skill(k.name).then((d) => { setText((t) => `${t.slice(0, from)}${d.body.trim()}${t.slice(to)}`); area.current?.focus() }).catch((e) => setError(errText(e)))
  } })) : []
  const chipSkills = isCrew ? [] : skillTokens(text, skills.filter((k) => !hiddenSkills.includes(k.name)).map((k) => k.name)).map((n) => ({ name: n, description: skills.find((k) => k.name === n)?.description ?? '' }))
  const slashItems: Item[] = skillMenu ? dollarItems : argCmd?.complete
    ? argChoices.map((o) => ({ key: o.value, left: o.value, right: o.label, pick: (run) => (run && o.value.toLowerCase() === argMatch![2]!.trim().toLowerCase() ? void runCommand(argCmd, o.value) : setText(`/${argCmd.name} ${o.value}`)) }))
    : modelArg
    ? choices.map((m) => ({ key: m.id, left: m.id === 'default' ? 'default' : m.id, right: m.label, pick: () => setText(`/model ${m.id}`) }))
    : [
      ...matches.map((c) => ({ key: c.name, left: `/${c.name}${c.args ? ` ${c.args}` : ''}`, right: c.description, pick: (run: boolean) => pickCommand(c, run) })),
      // The Bot's installed skills, after the commands: picking one asks the Bot to use it.
      ...(typing && !isCrew && settings.slashSkills !== false ? skills.filter((k) => [k.name, skillTitle(k.name).replace(/ /g, '-')].some((n) => n.toLowerCase().startsWith(text.slice(1).toLowerCase())) && !COMMANDS.some((c) => c.name === k.name) && !hiddenSkills.includes(k.name)).map((k) => ({ key: `skill-${k.name}`, left: devMode ? `/${k.name}` : <span className="slash-name">{skillTitle(k.name)}</span>, right: skillLine(k.description), pick: () => { setText(`Use the ${k.name} skill: `); area.current?.focus() } })) : []),
    ]
  // "@": pick a Bot / crew / @everyone from the known set; the chip is stored with the message.
  const mq = typing || modelArg || argChoices.length || skillMenu ? null : mentionQuery(text, caret)
  useEffect(() => setIdx(0), [mq?.query])
  const mentionItems: Item[] = !mq ? [] : mentionOptions(agents, crews.crews, mq.query, { self: inCrew ? undefined : agentId, crewId: inCrew, memberIds: inCrew ? crews.crews.find((c) => c.id === inCrew)?.memberIds : undefined }).map((o) => ({
    key: `${o.kind}-${o.id}`, left: o.kind === 'everyone' ? '@everyone' : o.name,
    right: o.kind === 'everyone' ? 'everyone in this crew' : o.kind === 'crew' ? 'Crew' : '',
    lead: o.kind === 'bot' ? <Avatar agent={agents.find((a) => a.id === o.id) ?? { id: o.id, name: o.name }} size="sm" /> : o.kind === 'crew' ? <CrewAvatar members={(crews.crews.find((c) => c.id === o.id)?.memberIds ?? []).flatMap((id) => agents.find((x) => x.id === id) ?? [])} size={20} /> : <Icon name="usersGroup" size={16} />,
    pick: () => pickMention(o),
  }))
  const items = mq ? mentionItems : slashItems
  const popup = mq ? mentionItems.length > 0 && !closed : (typing || skillMenu || !!modelArg || argChoices.length > 0) && !closed && items.length > 0
  const pickMention = (o: MentionOption) => {
    const r = applyMention(text, caret, o)
    setText(r.text)
    setChips((cur) => [...cur.filter((c) => c.id !== r.chip.id), r.chip])
    pendingCaret.current = r.caret
    setCaret(r.caret)
    area.current?.focus()
  }
  useEffect(() => { if (popup) document.getElementById(`slash-${idx}`)?.scrollIntoView?.({ block: 'nearest' }) }, [popup, idx])
  const listId = 'slash-list'
  const me = agents.find((x) => x.id === agentId)
  const plan = !isCrew && !!me?.planMode
  const sessionId = me?.currentSessionId ?? ''
  const setPlan = (on: boolean) => updateAgentOptimistic(me, agentId, { planMode: on }, { patchAgent, update: api.updateAgent, refresh: refreshAgents })
  const mode = modeOf(me, settings.autonomy)
  const setMode = async (m: Mode) => {
    if (m === mode) return
    // The confirm opens from a menu row that is already gone, so its focus return lands on the page body: put focus back in the composer either way.
    const back = () => requestAnimationFrame(() => area.current?.focus())
    if (m === 'skip' && !await askConfirm({ title: t('Skip permissions?'), body: SKIP_CONFIRM_COPY, confirmLabel: t('Skip permissions'), danger: true })) return back()
    if (m !== 'skip' && needsActConfirmation(mode === 'skip' ? 'act' : chatStep(me, settings.autonomy), m) && !await askConfirm({ title: t('Act on its own?'), body: ACT_ON_OWN_CONFIRMATION_COPY, confirmLabel: t('Turn on') })) return back()
    await updateAgentOptimistic(me, agentId, modePatch(m), { patchAgent, update: api.updateAgent, refresh: refreshAgents })
    back()
  }
  const cycleMode = () => { setMode(nextMode(mode)).catch((e) => setError(errText(e))).finally(() => area.current?.focus()) }
  const togglePlan = () => { setPlan(!plan).catch((e) => setError(errText(e))).finally(() => area.current?.focus()) }
  const runCommand = async (c: (typeof COMMANDS)[number], args: string) => {
    setText('')
    try {
      await c.run(args, {
        agentId, newChat: isCrew ? () => setToast('A crew room is one continuous chat') : onNewChat, stop: () => api.interrupt(agentId, undefined, isCrew ? undefined : sessionId), openPane: onPane, showHelp: () => setText('/'), openGuide: () => openBeside({ type: 'doc', id: 'guide', title: t('Tabs guide') }, agentId),
        meeting: (a) => pluginsOn.includes('meetings') ? runMeetingCommand(a, agentId, setToast, openBeside) : setToast(`Meetings is off. Turn it on in ${SETTINGS_PATHS.meetings}.`),
        aside: (t) => { if (isCrew) return setToast('/btw works in a Bot chat'); void submit({ text: `By the way: ${t}`, images: [], docs: [], mentions: [], messageId: crypto.randomUUID(), queue: false }) },
        plan: async (t) => {
          if (isCrew) return setToast('Plan mode works in a Bot chat')
          await setPlan(true)
          if (t) void submit({ text: t, images: [], docs: [], mentions: [], messageId: crypto.randomUUID(), queue: false })
        },
        remember: (t, shared) => api.remember(agentId, t, shared), notify: setToast,
        edit: () => { const a = agents.find((x) => x.id === agentId); if (a) setEditor({ mode: a.kind, agent: a }) },
        setModel: (m) => setChatPrefs(agentId, { model: m || null }), // this chat only; the Bot keeps its own model
        models: async () => asChoices(modelOptions(await api.providers())),
      })
    } catch (e) { setError(errText(e)); setText(text) }
  }
  useLayoutEffect(() => {
    const c = pendingCaret.current
    if (c != null) { area.current?.setSelectionRange(c, c); pendingCaret.current = null }
  }, [text])
  useLayoutEffect(() => {
    const el = area.current
    if (!el || NATIVE_AUTOSIZE || !(el instanceof HTMLTextAreaElement)) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  /** A failed upload stays as a red chip with the reason and a Retry; it never disappears silently. */
  const startUpload = (doc: Doc) => {
    const patch = (p: Partial<Doc>) => setDocs((cur) => cur.map((d) => (d.key === doc.key ? { ...d, ...p } : d)))
    patch({ error: undefined, progress: 0 })
    api.uploadAttachment(agentId, doc.file, (progress) => patch({ progress })).then((ref) => {
      if (dropped.current.delete(doc.key)) void api.deleteAttachment(ref.id).catch(() => {})
      else patch({ ref, progress: 1 })
    }).catch((e) => {
      if (dropped.current.delete(doc.key)) return
      patch({ error: errText(e) })
    })
  }
  const heldImages = useRef(images)
  heldImages.current = images
  const addDoc = (f: File, kind: Doc['kind']) => {
    const doc: Doc = { key: crypto.randomUUID(), name: f.name, size: f.size, kind, progress: 0, file: f }
    setDocs((cur) => [...cur, doc])
    startUpload(doc)
  }
  const addFiles = async (files: File[]) => {
    setAttachErr(null)
    const errors: string[] = []
    const imgs: File[] = []
    for (const f of files) {
      const isImg = IMAGE_TYPES.includes(f.type) && kindOfName(f.name) === 'image'
      const v = checkUpload(f)
      if (!v.ok) { errors.push(`${displayName(f.name)}: ${v.error}`); continue }
      if (isImg) { imgs.push(f); continue }
      addDoc(f, v.kind)
    }
    if (errors.length) setAttachErr(errors.join('\n'))
    if (!imgs.length) return
    setPreparing((n) => n + imgs.length) // images still decoding count as uploading: Enter must not send the text without them
    const done = await Promise.allSettled(imgs.map((f) => prepareImage(f, settings.resizeImages !== false))) // one bad image must not drop the others
    setPreparing((n) => n - imgs.length)
    const { inline, files: rest } = splitForMessage(heldImages.current, done.flatMap((d, i) => (d.status === 'fulfilled' ? [{ image: d.value, file: imgs[i]! }] : [])))
    if (inline.length) { const added = inline.map((x) => x.image); heldImages.current = [...heldImages.current, ...added]; setImages((cur) => [...cur, ...added]) }
    for (const x of rest) addDoc(imageFile(x.image, x.file), 'image') // more pictures than one request takes: stored and named to the Bot
    const bad = done.find((d): d is PromiseRejectedResult => d.status === 'rejected')
    if (bad) setError(errText(bad.reason))
  }
  // Files can be dropped anywhere in the window (Electron would otherwise just ignore a drop outside the composer). Other drop zones preventDefault first.
  const add = useRef(addFiles)
  add.current = addFiles
  const addTextRef = useRef(addToText)
  addTextRef.current = addToText
  const attachLibrary = async (id: string) => {
    const f = await fileBlob(id)
    await add.current([new File([f.blob], f.name, { type: 'application/octet-stream' })])
  }
  const attachRef = useRef(attachLibrary)
  attachRef.current = attachLibrary
  useEffect(() => { // Library Quick Look's "Ask <Bot> about this"
    const take = () => { const id = consumeAttach(agentId); if (!id) return; void attachRef.current(id).catch((err) => setAttachErr(errText(err))); area.current?.focus() }
    take()
    return on('attach-library', (d) => { if ((d as { agentId?: string } | undefined)?.agentId === agentId) take() })
  }, [agentId])
  useEffect(() => { // files dropped on this chat's sidebar row
    const take = () => { const f = takeDrop(agentId); if (f) void add.current(f) }
    take()
    return on('attach-files', (d) => { if (d === agentId) take() })
  }, [agentId])
  useEffect(() => {
    const inChat = (e: DragEvent) => !!(e.target as Element | null)?.closest?.('.chat, .composer, .cs-chat')
    // The side panel is its own zone: a drop there belongs to what is under it (a coding composer, a page), never this chat. Without this a file dropped on the panel's page landed in the Bot's chat.
    const inStage = (e: DragEvent) => !!(e.target as Element | null)?.closest?.('.stage') && !inChat(e)
    const has = (e: DragEvent) => active.current && !!dropFiles(e)
    const over = (e: DragEvent) => {
      if (!active.current) return
      if ((e.target as Element | null)?.closest?.('.bs') || inStage(e)) { setDragging(false); return } // the tab strip is its own drop zone: no chat cue there, and moving from the chat onto it clears the ring
      if (e.dataTransfer?.types.includes(PAGE_MIME) && inChat(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDragging(true); return }
      if (active.current && hasLibraryDrag(e) && inChat(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; setDragging(true); return }
      if (has(e)) { e.preventDefault(); setDragging(true) }
    }
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDragging(false) }
    const drop = (e: DragEvent) => {
      setDragging(false)
      if (!active.current) return
      if (inStage(e)) return
      const page = e.dataTransfer?.getData(PAGE_MIME)
      if (page && inChat(e)) { e.preventDefault(); pickRef.current(page); return }
      if (active.current && hasLibraryDrag(e) && inChat(e)) {
        const drag = unpackDrag(e.dataTransfer?.getData(FILE_MIME) ?? '')
        if (drag) { e.preventDefault(); void attachRef.current(drag.id).catch((err) => setAttachErr(errText(err))) }
        return
      }
      const fs = active.current ? dropFiles(e) : null
      if (fs) {
        e.preventDefault()
        // A folder dropped from Finder inserts its path (nothing uploads); needs the server on this computer, which is where the path means something.
        const dirs: string[] = [], rest: File[] = []
        Array.from(e.dataTransfer?.items ?? []).forEach((it) => { const f = it.getAsFile(); if (!f) return; const d = it.webkitGetAsEntry?.()?.isDirectory ? window.desktop?.pathForFile?.(f) : ''; if (d) dirs.push(d); else rest.push(f) })
        if (!dirs.length) return void add.current(fs)
        void isRemoteServer().then((remote) => { if (remote) setToast('Folders can only be dropped when the server runs on this computer'); else addTextRef.current(folderPathText(dirs)) })
        if (rest.length) void add.current(rest)
      }
    }
    window.addEventListener('dragover', over); window.addEventListener('dragleave', leave); window.addEventListener('drop', drop)
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop) }
  }, [])
  // Typing or pasting while focus sits on the transcript (not in a field) goes to the composer; a digit stays with an open question's option shortcuts.
  const redirect = useRef<(e: KeyboardEvent) => void>(() => {})
  redirect.current = (e) => {
    if (!active.current || e.defaultPrevented || halted) return
    const t = e.target as Element | null
    if (t && t !== document.body && !t.closest?.('.transcript')) return
    if (t?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]') || document.querySelector('[role="dialog"], [role="menu"]')) return
    if (!redirectsToComposer({ key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, isComposing: e.isComposing }, waiting)) return
    e.preventDefault()
    setText((x) => x + e.key)
    area.current?.focus()
  }
  useEffect(() => { const on = (e: KeyboardEvent) => redirect.current(e); window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on) }, [])
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!active.current || e.defaultPrevented || halted) return
      const t = e.target as Element | null
      if (t && t !== document.body && !t.closest?.('.transcript')) return
      if (t?.closest?.('input, textarea, select, [contenteditable="true"]') || document.querySelector('[role="dialog"], [role="menu"]')) return
      const files = [...(e.clipboardData?.files ?? [])], pasted = e.clipboardData?.getData('text/plain') ?? ''
      if (!files.length && !pasted) return
      e.preventDefault()
      area.current?.focus()
      if (files.length) void add.current(files); else setText((x) => x + pasted)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [halted]) // eslint-disable-line react-hooks/exhaustive-deps
  const removeDoc = (d: Doc) => {
    setDocs((cur) => cur.filter((x) => x.key !== d.key))
    if (d.ref) void api.deleteAttachment(d.ref.id).catch(notifyError)
    else dropped.current.add(d.key)
  }

  // Sends shown before the server has them (lib/pendingSends): the payload stays here for Retry and Edit on a failed bubble.
  const payloads = useRef(new Map<string, Payload>())
  const busyNow = useRef(busy)
  busyNow.current = busy
  const restore = (payload: Payload) => {
    setText((cur) => cur || payload.text)
    setImages((cur) => (cur.length ? cur : payload.images))
    setDocs((cur) => (cur.length ? cur : payload.docs))
    setChips((cur) => (cur.length ? cur : payload.mentions))
    if (payload.page) setPageContext(agentId, pageContextOf(agentId) ?? payload.page)
  }
  const textNow = useRef(text)
  textNow.current = text
  setOutboxDev(devMode)
  useEffect(() => { startOutboxReplay() }, [])
  /** The outbox entry as a composer payload (a send restored after a reload has no live File objects; its attachments are already uploaded). */
  const payloadOf = (id: string): Payload | undefined => {
    const live = payloads.current.get(id)
    if (live) return live
    const e = outbox().get(id)
    if (!e) return undefined
    return { text: e.text, images: e.images ?? [], docs: e.attachments.map((a) => ({ key: a.id, name: a.name, size: a.size, kind: a.kind, progress: 1, file: new File([], a.name), ref: a })), mentions: e.mentions ?? [], replyTo: e.replyTo, messageId: e.id, queue: e.queue, ...(e.page ? { page: e.page } : {}) }
  }
  /** Run one send through the shared replayer (first try, Retry): the bubble, outbox and send chips follow from its hooks. */
  const run = async (id: string) => {
    inflight.current++
    setError(null)
    try {
      const r = await replayer.attempt(id, true)
      if (r.status === 'sent') { last.current = null; payloads.current.delete(id) } // stored: the server's copy replaces the pending bubble
      // A refusal the server will repeat, with an empty box: put the words back so nothing typed is lost.
      else if (r.status === 'failed' && r.definitive && !textNow.current) { const p = payloadOf(id); if (p) { dropPending(id); payloads.current.delete(id); restore(p) } }
    } finally { onPending?.(false); inflight.current-- }
  }
  const submitRef = useRef(run)
  useEffect(() => onPendingActions(agentId, {
    retry: (id) => { if (!outbox().get(id)) return; outbox().patch(id, { queue: false }); onPending?.(true); void submitRef.current(id) },
    edit: (id) => { const p = payloadOf(id); dropPending(id); payloads.current.delete(id); if (p) { restore(p); area.current?.focus() } },
  }), [agentId]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (payload: Payload) => {
    last.current = payload
    payloads.current.set(payload.messageId, payload)
    await run(payload.messageId)
  }
  submitRef.current = run

  const pickPage = (tabId: string) => { void attachPage(agentId, tabId).then((ok) => { if (!ok) setToast('That page has no address to attach yet.') }).catch((e) => setAttachErr(errText(e))) }
  const pickRef = useRef(pickPage)
  pickRef.current = pickPage
  const ready = docs.filter((d) => d.ref)
  const { uploading: docsUploading, failed } = chipState(docs)
  const uploading = docsUploading || preparing > 0
  /**
   * While a turn runs: Enter hands the message to it (read at its next tool result, like Claude Code); ⌘/Ctrl+Enter sends it now, cutting the step in flight (an empty box pushes what is waiting);
   * ⌘/Ctrl+Alt+Enter, or the New request button, answers it as a separate request alongside the turn; Alt+Enter (dev mode) and the Queue button wait for the turn's end.
   * A stop-intent ("stop", "cancel", etc.) during a busy turn aborts instead.
   */
  const restoring = useRef(false)
  useEffect(() => { if (restoring.current) { restoring.current = false; send('steer') } }, [resend]) // eslint-disable-line react-hooks/exhaustive-deps
  const send = (asked: 'steer' | 'queue' | 'now' | 'parallel' = 'steer') => {
    const mode = asked === 'steer' && busy && settings.followUpDefault === 'queue' ? 'queue' : asked // Settings > Chat > Follow-ups: Enter waits for the turn's end
    const queue = mode === 'queue'
    if (promptLengthError(text)) return
    if (cmd && parsed) return void runCommand(cmd, parsed.args)
    if (unknown && armed !== text) return setArmed(text)
    const t = text.trim()
    if (pasted.pending) return setToast('Secure or remove the pasted keys first')
    if (t && pasted.vet(t, () => send(mode))) return
    if (uploading) return setToast('Still uploading. Press Enter when it finishes') // before the empty guard, which would drop a file-only Enter silently
    if ((!t && images.length === 0 && ready.length === 0) || halted || failed) return
    if (t && images.length === 0 && ready.length === 0 && !pageCtx && showHelp(t, { view, page })) { setText(''); return }
    if (busy && isStopIntent(t) && images.length === 0 && ready.length === 0) { setText(''); stop(); return }
    setEditing(null)
    onPending?.(true)
    const payload = { text: t, images, docs: ready, mentions: chipsFor(t, chips), replyTo: reply?.entryId, messageId: crypto.randomUUID(), queue, ...(pageCtx ? { page: pageCtx } : {}) }
    // On screen now, before any upload or request: muted as Queued when the Bot is busy; the server's copy (same id) takes over when it lands.
    const entry: OutboxEntry = { id: payload.messageId, agentId, text: t, ...(images.length ? { images } : {}), ...(payload.mentions.length ? { mentions: payload.mentions } : {}), ...(payload.replyTo ? { replyTo: payload.replyTo } : {}), queue, ...(mode === 'now' && busy ? { now: true } : {}), ...(mode === 'parallel' && busy ? { parallel: true } : {}), attachments: ready.map((d) => d.ref!), ...(viewing ? { viewing: { kind: viewing.type, id: viewing.id, ...(viewing.seen !== undefined ? { version: viewing.seen } : {}) } } : {}), ...(pageCtx ? { page: pageCtx } : {}), at: Date.now(), attempts: 0, scope: scoped('') }
    outbox().put(entry) // durable before anything else: survives reload, crash and quit
    addPending({ id: payload.messageId, agentId, text: t, images, mentions: payload.mentions, replyTo: payload.replyTo, queued: (busy && mode !== 'parallel') || queue })
    setReply(null)
    setPageContext(agentId, null)
    recall.current = { at: -1, draft: '' }
    setText('')
    setChips([])
    setImages([])
    setDocs([])
    setAttachErr(null)
    void submit(payload)
  }
  // ⌘⇧Enter (keybinding rules): send what is in the visible box; lib/keyRules.ts then moves to the next Bot.
  const sendRef = useRef(send); sendRef.current = send
  useEffect(() => on('composer-send', (d) => { if ((d as { agentId: string }).agentId === agentId) sendRef.current('steer') }), [agentId])
  useEffect(() => on('send-next', () => { if (area.current && area.current.offsetParent !== null && area.current.value.trim()) sendRef.current('steer') }), [])
  const pickCommand = (c: (typeof COMMANDS)[number], run: boolean) => {
    if (c.args || !run) { setText(`/${c.name} `); area.current?.focus() } else void runCommand(c, '')
  }
  const stop = () => {
    const was = me?.status // idle at once (the typing state and Stop button go); the server's agent event confirms, a failure puts it back
    if (!isCrew && was && was !== 'idle') patchAgent(agentId, { status: 'idle' })
    return api.interrupt(agentId, undefined, isCrew ? undefined : sessionId).catch((e) => { if (!isCrew && was) patchAgent(agentId, { status: was }); setError(errText(e)) })
  }

  const mac = window.desktop?.environment?.platform === 'darwin' || /Mac/.test(navigator.platform)
  // The simple message box keeps the chat's controls here; each row says what it is set to now.
  const simple = settings.composerControls !== 'full'
  const attachItems: MenuEntry[] = [
    { label: t('Attach files…'), icon: 'file', onSelect: () => fileInput.current?.click() },
    ...(window.desktop?.pickFolder ? [{ label: t('Folder…'), icon: 'folder' as const, onSelect: () => { void isRemoteServer().then(async (remote) => { if (remote) return setToast('Folders can only be added when the server runs on this computer'); const p = await window.desktop.pickFolder().catch(() => null); if (p) { addToText(folderPathText([p])); area.current?.focus() } }) } }] : []),
    ...(!simple || pages.length ? [{ label: t('Open pages'), icon: 'globe' as const, sub: pages.map((p) => ({ label: pageLabel(p), onSelect: () => pickPage(p.tabId) })) }] : []),
    ...(simple && !isCrew ? [
      'sep' as const,
      { label: t('Mode: {mode}', { mode: modeLabel(mode, plan) }), icon: 'lock' as const, sub: modeItems(mode, plan, mac, (m) => { setMode(m).catch((e) => setError(errText(e))) }, (on) => { setPlan(on).catch((e) => setError(errText(e))) }) },
      ...(modelCtl.current ? [{ label: t('Model: {model}', { model: modelCtl.current.label }), icon: 'brain' as const, onSelect: () => modelCtl.current?.open() }] : []),
      ...(ctxCtl.current ? [{ label: t('Context: {used}', { used: ctxCtl.current.label }), icon: 'info' as const, onSelect: () => ctxCtl.current?.open() }] : []),
    ] : []),
  ]
  const plusMenu = pages.length > 0 || (simple && !isCrew)
  const plusLabel = simple && !isCrew ? t('Attach files, mode and model') : pages.length ? t('Attach') : t('Attach files')
  const stash = useComposerStash({
    mac, glass,
    snapshot: () => { const refs = docs.flatMap((d) => (d.ref ? [d.ref] : [])); return text.trim() || refs.length || images.length ? { text, docs: refs, images, meta: chips } : null },
    apply: (d, expired) => {
      setText((t) => (t.trim() && d.text ? `${t}\n\n${d.text}` : t || d.text))
      setImages((c) => [...c, ...(d.images ?? [])])
      setDocs((c) => [...c, ...((d.docs ?? []) as AttachmentRef[]).map((ref): Doc => ({ key: ref.id, name: ref.name, size: ref.size, kind: ref.kind, progress: 1, file: new File([], ref.name), ref }))])
      setChips((c) => [...c, ...((d.meta ?? []) as MentionChip[]).filter((x) => !c.some((y) => y.id === x.id))])
      if (expired) setAttachErr(`${expired} stashed file${expired === 1 ? '' : 's'} expired after 24 hours: attach again.`)
      area.current?.focus()
    },
    clear: () => { setText(''); setImages([]); setDocs([]); setChips([]) },
  })
  const lengthErr = promptLengthError(text)
  const hasContent = text.trim().length > 0 || images.length > 0 || ready.length > 0
  const actions = composerButtons(busy, hasContent)
  const stopShows = busy && !hasContent && !halted // the send button is Stop while a reply runs and the box is empty; typing turns it back into Send (steer)
  const stoppedMsg = error && /^stopped\b/i.test(error.trim())

  return (
    <div className="composer-wrap" ref={wrap}>
      {above}
      {dictOn && <DictateStatus target={agentId} />}
      {error && (
        <Banner
          kind={stoppedMsg ? 'warn' : 'error'}
          onDismiss={() => setError(null)}
          onRetry={!stoppedMsg && last.current ? () => { void submit(retryPayload(last.current!)) } : undefined}
        >
          {surfaceError(error, devMode)}
        </Banner>
      )}
      {popup && viewActive && ( // a kept-alive chat that is hidden keeps its text, not a popup (its anchor is display:none, so it would paint at 0,0)
        <Popover anchor={formRef} onClose={() => setClosed(true)} side="top" align="start" offset={8} role="listbox" sameWidth label={mq ? t('Mention a Bot or crew') : skillMenu ? t('Skills') : t('Commands')} id={listId} takeFocus={false} className="slash-list">
          <div className="slash-opts" onMouseDown={(e) => e.preventDefault() /* the text field keeps focus */}>
            {items.map((it, i) => (
              <div key={it.key} id={`slash-${i}`} role="option" aria-selected={i === idx} className={i === idx ? 'sel' : ''}
                onMouseMove={() => setIdx(i)} onClick={() => it.pick(true)}>
                {it.lead && <span className="pop-lead">{it.lead}</span>}
                <span className={it.lead ? 'truncate' : 'mono'}>{it.left}</span>
                <span className="hint truncate">{it.right}</span>
              </div>
            ))}
            {mq && !inCrew && <div role="presentation" className="pop-foot hint">{t('Invites a Bot to reply here once')}</div>}
          </div>
        </Popover>
      )}
      {unknown && <div className="hint slash-hint" role="status">{t('Unknown command — press Enter again to send as a message')}</div>}
      {waiting && hasContent && !popup && !unknown && <div className="hint slash-hint" role="status">{t('Replying will skip the pending card')}</div>}
      {pasted.chips}
      <ComposerShell
        as="form" barClass="composer-meta" ref={formRef as React.Ref<HTMLElement>} data-toast-clear dragging={dragging} inline={simple}
        className={`composer${plan ? ' mode-plan' : ''}`}
        onSubmit={(e) => { e.preventDefault(); send() }}
        top={<>
        <PluginPanels slot="composer-actions" agentId={agentId} />
        <SkillChips variant="bot" chips={chipSkills} load={async (n) => (await api.skill(n)).body.trim()} />
        {pageCtx && <ComposerPageChip ctx={pageCtx} onChange={(c) => setPageContext(agentId, c)} onRemove={() => setPageContext(agentId, null)} />}
        {reply && (
          <div className="reply-chip" role="status">
            <span className="reply-mini">{reply.quote}</span>
            <Button variant="ghost" aria-label={t('Cancel reply')} onClick={() => setReply(null)}><Icon name="x" size={10} /></Button>
          </div>
        )}
        {(images.length > 0 || docs.length > 0) && (
          <div className="attachments">
            {docs.map((d) => (
              <span className={`attachment doc${d.error ? ' failed' : ''}`} key={d.key} title={d.error ? `${d.name}: ${d.error}` : d.name} aria-busy={!d.ref && !d.error}>
                {d.ref
                  ? <button type="button" className="doc-open" aria-label={`Preview ${displayName(d.name)}`} title={t('Preview')} onClick={() => openInLibrary({ type: 'attachment', id: d.ref!.id, title: d.name, kind: d.kind }, agentId)}><Icon name={ICON[d.kind]} size={14} /></button>
                  : <Icon name={ICON[d.kind]} size={14} />}
                <span className="doc-text">
                  <span className="truncate">{displayName(d.name)}</span>
                  {d.error ? <span className="error-text" role="alert">{d.error}</span> : <span className="hint tnum">{d.ref ? fmtSize(d.size) : `Uploading ${Math.round(d.progress * 100)}%`}</span>}
                  {!d.ref && !d.error && <progress className="doc-progress" max={1} value={d.progress} aria-label={`Uploading ${displayName(d.name)}`} />}
                </span>
                {d.error && <button type="button" className="retry" aria-label={`Retry ${displayName(d.name)}`} onClick={() => { setDocs((cur) => retrying(cur, d.key)); startUpload(d) }}>{t('Retry')}</button>}
                <Tip label={t('Remove')} side="top"><button type="button" aria-label={`Remove ${displayName(d.name)}`} onClick={() => removeDoc(d)}><Icon name="x" size={10} /></button></Tip>
              </span>
            ))}
            {images.map((im, i) => (
              <span className="attachment" key={i}>
                <button type="button" className="annot-open" aria-label={`Draw on attachment ${i + 1}`} title={t('Draw on picture')} onClick={() => setAnnotate(i)}><img alt={`Attachment ${i + 1}`} src={`data:${im.mediaType};base64,${im.dataBase64}`} /></button>
                <Tip label={t('Remove')} side="top"><button type="button" aria-label={`Remove attachment ${i + 1}`} onClick={() => setImages((c) => c.filter((_, j) => j !== i))}>
                  <Icon name="x" size={10} />
                </button></Tip>
              </span>
            ))}
          </div>
        )}
        {annotate !== null && images[annotate] && <ImageAnnotator src={`data:${images[annotate]!.mediaType};base64,${images[annotate]!.dataBase64}`} mediaType={images[annotate]!.mediaType} onCancel={() => setAnnotate(null)} onDone={(im) => { setImages((c) => c.map((x, j) => (j === annotate ? im : x))); setAnnotate(null) }} />}
        {attachErr && <div className="attach-error error-text pre-wrap" role="alert">{attachErr}</div>}
        {lengthErr && <div className="attach-error error-text" role="alert">{lengthErr}</div>}
        </>}
        left={<>
          <Tip label={plusLabel} side="top"><Button ref={plusBtn} variant="ghost" size="sm" className={`cshell-icon${glass ? ' g-round' : ''}`} aria-label={plusLabel} aria-haspopup={plusMenu ? 'menu' : undefined} aria-expanded={plusMenu ? !!attachMenu : undefined} disabled={halted}
            onClick={(e) => { if (!plusMenu) return fileInput.current?.click(); const r = e.currentTarget.getBoundingClientRect(); setAttachMenu({ x: r.left, y: r.top - 8 }) }}>
            <Icon name="plus" />
          </Button></Tip>
          {attachMenu && <ContextMenu x={attachMenu.x} y={attachMenu.y} onClose={() => setAttachMenu(null)} items={attachItems} />}
          <input ref={fileInput} type="file" accept={ACCEPT} multiple hidden
            onChange={(e) => { void addFiles([...(e.target.files ?? [])]); e.target.value = '' }} />
          {stash.button}
        </>}
        right={!isCrew ? <>
          {(!simple || plan || mode !== modeOf(undefined, settings.autonomy)) && <ComposerMode mode={mode} plan={plan} mac={mac} onMode={(m) => { setMode(m).catch((e) => setError(errText(e))) }} onPlan={(on) => { setPlan(on).catch((e) => setError(errText(e))) }} />}
          <ComposerModel agentId={agentId} quiet={simple} anchor={plusBtn} ctl={modelCtl} />
          {agents.find((x) => x.id === agentId)?.kind === 'bot' && <ContextBar agentId={agentId} tick={ctxTick} onNewChat={onNewChat} quiet={simple} ctl={ctxCtl} />}
        </> : undefined}
        send={<>
          {stopShows ? (
            <Tip label={`Stop (${mac ? '⌘.' : 'Ctrl+.'})`} side="top"><Button variant="primary" icon="stop" className={`send stop cshell-send${glass ? ' g-round accent' : ''}`} aria-label={`Stop (${mac ? '⌘.' : 'Ctrl+.'})`} onClick={() => void stop()} /></Tip>
          ) : (
          <>
          {busy && (!simple || hasContent) && <Tip label={`Answer this as a separate request, alongside the running one (${mac ? '⌘⌥' : 'Ctrl+Alt+'}Enter)`} side="top"><Button variant="ghost" className="queue-btn cshell-txt" disabled={halted || uploading || failed || !hasContent} onClick={() => send('parallel')}>{t('New request')}</Button></Tip>}
          {busy && devMode && <Tip label={t('Queue for after this turn (Alt+Enter)')} side="top"><Button variant="ghost" className="queue-btn cshell-txt" disabled={halted || uploading || failed || !hasContent} onClick={() => send('queue')}>{t('Queue')}</Button></Tip>}
          <Tip label={busy ? `Queues for the running turn's next step (Enter). ${mac ? '⌘' : 'Ctrl+'}Enter sends now.` : t('Send (Enter)')} side="top"><button type="submit" className={`btn primary icon send cshell-send${glass ? ' g-round accent' : ''}`} disabled={halted || uploading || failed || !hasContent || !!lengthErr} aria-busy={uploading}
              aria-label={failed ? t('Remove or retry the failed file') : uploading ? t('Uploading attachments') : busy ? t('Send to the running turn') : t('Send')}>
              <Icon name="send" />
            </button></Tip>
          </>
          )}
        </>}
      >
          <ComposerField
            ref={area} rich={settings.richComposer === true} pickerOpen={!!popup} dictating={() => dictOn && getDictation().target === agentId} agentId={isCrew ? undefined : agentId} ariaLabel="Message" ariaControls={popup ? listId : undefined} ariaActivedescendant={popup && items[idx] ? `slash-${idx}` : undefined} value={text} disabled={halted}
            placeholderKeep={halted ? undefined : `Message ${agentName.length > 36 ? agentName.slice(0, 35).trimEnd() : agentName}`}
            placeholder={halted ? t('Stopped') : `Message ${agentName.length > 36 ? agentName.slice(0, 35).trimEnd() : agentName}${busy ? `: Enter queues, ${mac ? '⌘' : 'Ctrl+'}Enter sends now, Esc interrupts` : ''}`}
            onText={(v, c) => { setText(v); setCaret(c); if (v) warm() }}
            onCaret={setCaret}
            onFocus={warm}
            onPaste={(e) => {
              const files = [...e.clipboardData.files]
              const inline = pasteInline.current
              pasteInline.current = false
              const pastedText = e.clipboardData.getData('text/plain')
              if (!files.length && !inline && pasteBecomesFile(pastedText, text, settings.largePasteAttach !== false)) { e.preventDefault(); void addFiles([new File([pastedText], `pasted-text-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.txt`, { type: 'text/plain' })]); return }
              if (files.length) { e.preventDefault(); void addFiles(files); return }
              pasted.paste(e, inline)
            }}
            onKeyDown={(e) => {
              const dk = dictOn ? dictateShortcut(e, mac, getDictation().target === agentId) : null
              if (dk) { e.preventDefault(); emit(dk === 'toggle' ? 'dictate-toggle' : 'dictate-cancel', agentId); return }
              if ((e.key === 'v' || e.key === 'V') && e.shiftKey && (mac ? e.metaKey : e.ctrlKey)) pasteInline.current = true // ⌘/Ctrl+Shift+V pastes a long text inline
              if (isModeCycleKey(e, mac) && !isCrew && !e.nativeEvent.isComposing) { e.preventDefault(); cycleMode(); return }
              if (stash.onKeyDown(e)) return
              if (isPlanKey(e, mac) && !isCrew && !e.nativeEvent.isComposing) { e.preventDefault(); togglePlan(); return }
              if (popup) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length); return }
                if (e.key === 'Escape') { e.preventDefault(); setClosed(true); return }
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing)) { e.preventDefault(); items[idx]!.pick(e.key === 'Enter'); return }
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                if (!enterSends(settings.sendShortcut, isApproveKey(e, mac), text)) return // the owner's send shortcut: this Enter is a newline
                if (isApproveKey(e, mac) && !hasContent && waiting) return // ⌘↵ in an empty box approves the waiting card (ApprovalCardView listens on the window): send-now must not eat it
                e.preventDefault()
                const mode = enterSend(e, mac, devMode), now = mode === 'now' || mode === 'parallel'
                // Claude Code's send-now with nothing typed: push what is waiting; nothing to do while idle.
                if (now && !hasContent) { if (busy) void api.sendNow(agentId, isCrew ? undefined : sessionId).catch((err) => setError(errText(err))); return }
                send(mode)
              }
              else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !e.nativeEvent.isComposing && (e.key === 'ArrowUp' && !text && editUp() || walk(e.key === 'ArrowUp' ? 'up' : 'down'))) e.preventDefault() // like Claude Code: pull the newest waiting message back for editing (nothing waiting: the key does what it always did)
              else if (e.key === 'Escape' && !e.nativeEvent.isComposing && editing) { if (editing) { setText(editing.text); setImages(editing.images); restoring.current = true; setResend((n) => n + 1) } } // cancel the edit: the original goes back in line
              else if (e.key === 'Escape' && !e.nativeEvent.isComposing) { if (busy && !halted) void stop(); else area.current?.blur() } // the pickers took Esc above; now it interrupts a running turn (the text stays), else leaves the box (⌘L comes back)
            }}
          />
      </ComposerShell>
    </div>
  )
}
