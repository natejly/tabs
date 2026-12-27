import { BOT_FILE_MAX, CODE_ENGINE_LABELS, type Agent, type BotCopyInfo, type BotFileExport, type BotFileRoutine, type BotFileView } from '@boathouse/protocol'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { t } from '../../../../shared/i18n'
import { errText } from '../../api'
import { modelName, useProviders } from '../../components/ModelSelect'
import { useApp } from '../../context'
import { formatActiveHours, formatTime12, intervalLabel } from '../../lib/format'
import { humanCron, triggerChip } from '../../lib/routines'
import { Avatar, Banner, Button, Checkbox, Field, Modal, Spinner } from '../../ui'
import './agents.css'
import { botFileApi } from './api'
import { copyName, toggled } from './names'
import { openBotFile, useBotFile } from './open'

const close = () => openBotFile(null)
const names = (l: string[]) => l.join(', ')

/** The new Bot's chat, once it is in the list. */
function useCreated() {
  const { refreshAgents, select, toast } = useApp()
  return async (a: Agent) => { await refreshAgents(); select(a.id); close(); toast(t('{name} created', { name: a.name })) }
}
/** Run once at a time; a failure is a sentence for the dialog. */
function useSubmit(run: () => Promise<Agent>) {
  const created = useCreated(), { refreshAgents } = useApp()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true); setErr(null)
    try { await created(await run()) } catch (x) { setErr(errText(x)); setBusy(false); void refreshAgents() }
  }
  return { busy, err, submit }
}

function PickFile({ label, onPick }: { label: string; onPick(f: File): void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input ref={input} type="file" accept=".json,application/json" hidden aria-label={label} data-testid="botfile-input" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPick(f) }} />
      <Button type="button" onClick={() => input.current?.click()}>{label}</Button>
    </>
  )
}
/** In New Bot, beside the templates. */
export function ImportBot() {
  const { setEditor } = useApp()
  return <div><PickFile label={t('Import from a file…')} onPick={(file) => { setEditor(null); openBotFile({ kind: 'import', file }) }} /></div>
}

function Duplicate({ agent }: { agent: Agent }) {
  const { agents } = useApp()
  const [name, setName] = useState(() => copyName(agent.name, agents.map((a) => a.name)))
  const [info, setInfo] = useState<BotCopyInfo | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [routines, setRoutines] = useState<ReadonlySet<string>>(new Set())
  const [heartbeat, setHeartbeat] = useState(false)
  const load = () => { setLoadErr(null); botFileApi.copyInfo(agent.id).then(setInfo, (e) => setLoadErr(errText(e))) }
  useEffect(load, [agent.id])
  const { busy, err, submit } = useSubmit(() => botFileApi.duplicate(agent.id, { name: name.trim(), routines: [...routines], heartbeat }))
  return (
    <Modal title={t('Duplicate {name}', { name: agent.name })} onClose={close} footer={
      <>
        <span className="spacer" />
        <Button type="button" onClick={close}>{t('Cancel')}</Button>
        <Button type="submit" form="bot-duplicate" disabled={busy || !info || !name.trim()} loading={busy} variant="primary">{t('Duplicate')}</Button>
      </>
    }>
      <form id="bot-duplicate" className="stack botfile" onSubmit={(e) => void submit(e)}>
        <Field label={t('Name')}>{(id) => <input id={id} value={name} maxLength={100} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />}</Field>
        <p>{t('The copy gets the same instructions, model, apps, skills and limits, the same look in another color, and an empty chat.')}</p>
        <p className="hint">{t('Not copied: chats, memories, files, logins, and anything you allowed {name} to do without asking.', { name: agent.name })}</p>
        {loadErr && <Banner kind="error" onRetry={load}>{loadErr}</Banner>}
        {!info && !loadErr && <Spinner />}
        {info && (info.routines.length > 0 || info.heartbeatMinutes !== undefined) && (
          <fieldset>
            <legend>{t('What the copy does on its own')}</legend>
            <span className="hint">{t('Off unless you pick it, so two Bots do not do the same job.')}</span>
            {info.heartbeatMinutes !== undefined && <Checkbox checked={heartbeat} onChange={setHeartbeat} label={`${t('Heartbeat')} · ${intervalLabel(info.heartbeatMinutes)}`} />}
            {info.routines.map((r) => <Checkbox key={r.id} checked={routines.has(r.id)} onChange={(on) => setRoutines((s) => toggled(s, r.id, on))} label={[r.name, triggerChip(r), ...(r.paused ? [t('Paused')] : [])].join(' · ')} />)}
          </fieldset>
        )}
        {info && info.skipped.length > 0 && <p className="hint">{t('These routines stay with {name} only: {routines}. A webhook has its own address, and some routines belong to something only this Bot has, such as a canvas it keeps updated or a coding session.', { name: agent.name, routines: names(info.skipped) })}</p>}
        {err && <div className="error-text" role="alert">{err}</div>}
      </form>
    </Modal>
  )
}

const schedule = (r: BotFileRoutine) => `${humanCron(r.cron) ?? r.cron} (${r.timezone})`

/** Everything in the file that is not a choice. `source`: this is the owner's own Bot, not a file from somewhere else. */
function Facts({ view, source }: { view: BotFileView; source?: boolean }) {
  const { list } = useProviders()
  const model = view.model && (modelName(list ?? [])(view.model.id) ?? view.model.id)
  const rows: [string, ReactNode][] = [
    ...(view.role ? [[t('Role'), view.role] as [string, ReactNode]] : []),
    [t('Model'), !view.model ? t('Your default model') : view.model.here || source ? model : t('Your default model ({model} is not connected here)', { model: model! })],
    ...(view.codingEngine ? [[t('Coding engine'), [CODE_ENGINE_LABELS[view.codingEngine], view.codingModel].filter(Boolean).join(' · ')] as [string, ReactNode]] : []),
    ...(view.codeRunsOn ? [[t('Code mode runs on'), view.codeRunsOn === 'mac' ? t('Server sandbox') : t("Bot's computer")] as [string, ReactNode]] : []),
    ...(view.ambition ? [[t('Ambition'), { off: t('Off'), normal: t('Normal'), high: t('High') }[view.ambition]] as [string, ReactNode]] : []),
    ...(view.activeHours !== undefined ? [[t('Active hours'), formatActiveHours(view.activeHours)] as [string, ReactNode]] : []),
    ...(view.digestTime !== undefined ? [[t('Daily digest'), view.digestTime ? formatTime12(view.digestTime) : t('Off')] as [string, ReactNode]] : []),
  ]
  const have = view.skills.filter((s) => s.here).map((s) => s.name), missing = view.skills.filter((s) => !s.here).map((s) => s.name)
  if (have.length) rows.push([t('Skills'), names(have)])
  if (missing.length) rows.push([t('Skills not installed here'), names(missing)])
  return (
    <>
      <div className="row gap-3">
        {view.avatar?.mate && <Avatar agent={{ name: view.name, avatar: view.avatar }} size="md" />}
        <dl className="routine-facts">{rows.map(([k, v]) => [<dt key={`${k}-t`}>{k}</dt>, <dd key={k}>{v}</dd>])}</dl>
      </div>
      <div className="field">
        <span className="item-title">{t('Instructions')}</span>
        {view.instructions.trim() ? <pre className="append-preview botfile-text" tabIndex={0} aria-label={t('Instructions')}>{view.instructions}</pre> : <span className="hint">{t('None')}</span>}
      </div>
    </>
  )
}
const Words = ({ r }: { r: BotFileRoutine }) => <pre className="append-preview botfile-text" tabIndex={0} aria-label={r.name}>{r.prompt ?? t('Sends you this reminder: {text}', { text: r.reminder ?? '' })}</pre>

function saveFile(f: BotFileExport): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([f.text], { type: 'application/json' }))
  a.download = f.filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/** A setting whose value a file cannot hold, by its field in the file. */
const setting = (k: string): string => {
  if (k === 'instructions') return t('The end of the instructions, which are too long for a file')
  return ({ role: t('Role'), model: t('Model'), codingModel: t('Coding model') } as Record<string, string>)[k] ?? k
}

function Export({ agent }: { agent: Agent }) {
  const [file, setFile] = useState<BotFileExport | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = () => { setErr(null); botFileApi.exported(agent.id).then(setFile, (e) => setErr(errText(e))) }
  useEffect(load, [agent.id])
  const left = file && [
    ...(file.leftOut.apps.length ? [t('Apps added on this computer: {apps}', { apps: names(file.leftOut.apps) })] : []),
    ...(file.leftOut.routines.length ? [t('Routines a file cannot hold: {routines}', { routines: names(file.leftOut.routines) })] : []),
    ...file.leftOut.settings.map(setting),
    ...(file.leftOut.photo ? [t('The photo')] : []),
    ...(file.leftOut.limits ? [t('The limits you set on its tools')] : []),
  ]
  return (
    <Modal title={t('Export {name}', { name: agent.name })} size="lg" onClose={close} footer={
      <>
        <span className="spacer" />
        <Button type="button" onClick={close}>{t('Close')}</Button>
        <Button type="button" disabled={!file} onClick={() => file && saveFile(file)} variant="primary">{t('Save file')}</Button>
      </>
    }>
      <div className="stack botfile">
        <p>{t('The file never includes passwords, logins, tokens, chats or memories. It does include the text below, so check it for anything private before you share it.')}</p>
        {err && <Banner kind="error" onRetry={load}>{err}</Banner>}
        {!file && !err && <Spinner />}
        {file && (
          <>
            {file.hidden && <Banner kind="warn">{t('Something here looked like a password or key. The file has a placeholder in its place.')}</Banner>}
            <Facts view={file.view} source />
            {file.view.apps.length > 0 && <div className="field"><span className="item-title">{t('Apps and tools')}</span><span>{names(file.view.apps.map((a) => a.name))}</span></div>}
            {(file.view.routines.length > 0 || file.view.heartbeatMinutes !== undefined) && (
              <fieldset>
                <legend>{t('What it does on its own')}</legend>
                <span className="hint">{t('Whoever imports the file is asked before any of this is turned on.')}</span>
                {file.view.heartbeatMinutes !== undefined && <span>{`${t('Heartbeat')} · ${intervalLabel(file.view.heartbeatMinutes)}`}</span>}
                {file.view.routines.map((r, i) => <div key={i} className="stack gap-1"><span>{`${r.name} · ${schedule(r)}`}</span><Words r={r} /></div>)}
              </fieldset>
            )}
            {left!.length > 0 && <div className="field"><span className="item-title">{t('Not in the file')}</span><ul className="hint">{left!.map((l) => <li key={l}>{l}</li>)}</ul></div>}
          </>
        )}
      </div>
    </Modal>
  )
}

const WHOLE = 4 // bytes a character can take
type Loaded = { text: string; view: BotFileView }

function Import({ file }: { file: File }) {
  const [got, setGot] = useState<Loaded | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    let dead = false
    setGot(null); setErr(null); setSlow(false)
    const wait = setTimeout(() => setSlow(true), 300) // most files are read at once: no window that opens only to be replaced
    const read = async () => {
      if (file.size > BOT_FILE_MAX * WHOLE) throw new Error(t('This file is too big to be a Bot file.'))
      const text = await file.text()
      return { text, view: await botFileApi.read(text) }
    }
    read().then((g) => { if (!dead) setGot(g) }, (e) => { if (!dead) setErr(errText(e)) })
    return () => { dead = true; clearTimeout(wait) }
  }, [file])
  if (got) return <Review {...got} />
  if (!err && !slow) return null
  return (
    <Modal title={t('Import a Bot')} onClose={close} footer={<>{err && <PickFile label={t('Choose another file')} onPick={(f) => openBotFile({ kind: 'import', file: f })} />}<span className="spacer" /><Button type="button" onClick={close}>{t('Cancel')}</Button></>}>
      {err ? <Banner kind="error">{err}</Banner> : <Spinner />}
    </Modal>
  )
}

/** What the file holds, before anything exists. Everything the Bot could use or do on its own starts unpicked. */
function Review({ text, view }: Loaded) {
  const { agents } = useApp()
  const [name, setName] = useState(view.name)
  const [apps, setApps] = useState<ReadonlySet<string>>(new Set())
  const [routines, setRoutines] = useState<ReadonlySet<number>>(new Set())
  const [heartbeat, setHeartbeat] = useState(false)
  const { busy, err, submit } = useSubmit(() => botFileApi.create({ text, name: name.trim(), apps: [...apps], routines: [...routines], heartbeat }))
  const here = view.apps.filter((a) => a.here), missing = view.apps.filter((a) => !a.here).map((a) => a.name)
  const taken = agents.some((a) => a.name.toLowerCase() === name.trim().toLowerCase())
  return (
    <Modal title={t('Import a Bot')} size="lg" onClose={close} footer={
      <>
        <PickFile label={t('Choose another file')} onPick={(f) => openBotFile({ kind: 'import', file: f })} />
        <span className="spacer" />
        <Button type="button" onClick={close}>{t('Cancel')}</Button>
        <Button type="submit" form="bot-import" disabled={busy || !name.trim()} loading={busy} variant="primary">{t('Create Bot')}</Button>
      </>
    }>
      <form id="bot-import" className="stack botfile" onSubmit={(e) => void submit(e)}>
        <p>{t('Nothing is created yet. Read what the file holds: whoever wrote it decides what this Bot tries to do.')}</p>
        <p>{t('Like every Bot, it can open web pages, and read what your Bots know about you (your name, people, preferences and other shared memories), without asking you. Only import a file from someone you trust.')}</p>
        <p className="hint">{t('For everything else it starts in Ask first: it asks you before it changes or sends anything. It cannot message your other Bots or change what they know about you until you allow that in its settings. It starts with no logins, chats or memories of its own.')}</p>
        {view.cleaned && <Banner kind="warn">{t('This file had hidden characters in its text. They were taken out; what you see is what the Bot gets.')}</Banner>}
        <Field label={t('Name')}>{(id) => <><input id={id} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />{taken && <span className="hint">{t('You already have a Bot with this name.')}</span>}</>}</Field>
        <Facts view={view} />
        {here.length > 0 && (
          <fieldset>
            <legend>{t('Apps and tools it asks for')}</legend>
            <span className="hint">{t('Off unless you pick them. You can change this later in the Bot\'s settings.')}</span>
            {here.length > 3 && <Checkbox checked={apps.size === here.length} indeterminate={apps.size > 0 && apps.size < here.length} onChange={(on) => setApps(new Set(on ? here.map((a) => a.id) : []))} label={t('All of them')} />}
            {here.map((a) => <Checkbox key={a.id} checked={apps.has(a.id)} onChange={(on) => setApps((s) => toggled(s, a.id, on))} label={a.name} />)}
          </fieldset>
        )}
        {missing.length > 0 && <p className="hint">{t('Not available here, so left out: {apps}', { apps: names(missing) })}</p>}
        {(view.routines.length > 0 || view.heartbeatMinutes !== undefined) && (
          <fieldset>
            <legend>{t('What it wants to do on its own')}</legend>
            <span className="hint">{t('Off unless you pick it. Each one runs without you and uses your model plan or key.')}</span>
            {view.heartbeatMinutes !== undefined && <Checkbox checked={heartbeat} onChange={setHeartbeat} label={`${t('Heartbeat')} · ${intervalLabel(view.heartbeatMinutes)}`} />}
            {view.routines.map((r, i) => (
              <div key={i} className="stack gap-1">
                <Checkbox checked={routines.has(i)} disabled={!!r.problem} onChange={(on) => setRoutines((s) => toggled(s, i, on))} label={`${r.name} · ${schedule(r)}`} />
                {r.problem && <span className="hint">{t('Cannot run here: {why}', { why: r.problem })}</span>}
                <Words r={r} />
              </div>
            ))}
          </fieldset>
        )}
        {err && <div className="error-text" role="alert">{err}</div>}
      </form>
    </Modal>
  )
}

export function BotFileHost() {
  const d = useBotFile()
  if (!d) return null
  return d.kind === 'import' ? <Import file={d.file} /> : d.kind === 'export' ? <Export agent={d.agent} /> : <Duplicate agent={d.agent} />
}
