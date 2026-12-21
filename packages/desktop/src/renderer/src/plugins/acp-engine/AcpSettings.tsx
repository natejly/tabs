import type { AcpAgentInput, AcpAgentView, AcpAgentsRes, AcpRegistryEntry } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { ApiError, errText } from '../../api'
import { Button, Field, Select, Skeleton, Switch } from '../../ui'
import { Combobox } from '../../ui/index'
import { acpApi } from './api'
import { t } from '../../../../shared/i18n'

const CUSTOM = 'custom'
/** The saved list as the PUT body: a preset carries no command (the server uses the template), a custom entry carries its line. */
const input = (a: AcpAgentView): AcpAgentInput => ({ id: a.id, ...(a.preset ? { preset: a.preset } : { command: a.command }), ...(a.displayName ? { name: a.displayName } : {}), ...(a.signIn ? { signIn: a.signIn } : {}), ...(a.project ? { project: a.project } : {}), ...(a.location ? { location: a.location } : {}), ...(a.launchArgs ? { launchArgs: a.launchArgs } : {}), enabled: a.enabled })

/**
 * Other agents: coding sessions on any ACP agent (Gemini CLI, Kiro, a local command). Presets are command templates picked from a list; only a custom
 * entry takes a typed command. Boathouse never installs an agent, so a missing one reads "Not installed". The agent decides which actions it asks about.
 */
export function AcpSettings() {
  const [st, setSt] = useState<AcpAgentsRes | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false) // owner-only route: anyone else sees nothing, not an error
  const [pick, setPick] = useState('gemini')
  const [cmd, setCmd] = useState('')
  const [name, setName] = useState('')
  const [signIn, setSignIn] = useState('google')
  const [project, setProject] = useState('')
  const [location, setLocation] = useState('')
  const [launchArgs, setLaunchArgs] = useState('')
  const [browse, setBrowse] = useState<AcpRegistryEntry[] | 'loading' | null>(null)
  const [browseNote, setBrowseNote] = useState('') // null = Browse not opened: the registry is never fetched until it is
  const [chosen, setChosen] = useState<AcpRegistryEntry | null>(null)
  const [copied, setCopied] = useState(false)
  const run = async (fn: () => Promise<AcpAgentsRes>) => {
    setBusy(true); setNote(null)
    try { setSt(await fn()) } catch (e) { if (e instanceof ApiError && e.status === 403) setHidden(true); else setNote(errText(e)) } finally { setBusy(false) }
  }
  useEffect(() => { void run(() => acpApi.agents()) }, [])
  if (hidden) return null
  const agents = st?.agents ?? []
  const save = (next: AcpAgentInput[]) => run(() => acpApi.save(next))
  const all = () => agents.map(input)
  const add = async () => {
    const extra: Partial<AcpAgentInput> = pick === 'antigravity' ? { signIn, ...(method?.needsProject && project.trim() ? { project: project.trim() } : {}), ...(method?.needsProject && location.trim() ? { location: location.trim() } : {}) } : pick === 'pi' && launchArgs.trim() ? { launchArgs: launchArgs.trim() } : {}
    const entry: AcpAgentInput = pick === CUSTOM ? { command: cmd.trim(), ...(name.trim() ? { name: name.trim() } : {}), enabled: true } : { preset: pick, ...(name.trim() ? { name: name.trim() } : {}), ...extra, enabled: true }
    await save([...all(), entry])
    setCmd(''); setName(''); setProject(''); setLocation(''); setLaunchArgs('')
  }
  const openBrowse = async (fresh = false) => {
    setBrowse('loading'); setNote(null)
    try { const r = await acpApi.registry(fresh); setBrowse(r.entries); setBrowseNote(r.note ?? '') } catch (e) { setBrowse(null); setNote(errText(e)) }
  }
  /** Picking a registry agent fills the form (name, command, args) for the owner to check and add. Nothing is installed. */
  const choose = (id: string) => {
    const e = Array.isArray(browse) ? browse.find((x) => x.id === id) : undefined
    if (!e) return
    setChosen(e); setCopied(false); setPick(CUSTOM); setName(e.name); setCmd([e.command, ...e.args].join(' '))
  }
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setCopied(true) } catch { setNote('Copy did not work. Select the command and copy it.') } }
  const picked = st?.presets.find((p) => p.id === pick)?.profile
  const method = picked?.signInMethods?.find((m) => m.id === signIn)
  const options = [...(st?.presets ?? []).map((p) => ({ value: p.id, label: p.label })), { value: CUSTOM, label: t('Custom command') }]
  return (
    <div className="card" role="group" aria-label={t('Other agents')} data-setting="models.acp-agents">
      <div className="row gap"><strong className="grow">{t('Other agents')}</strong></div>
      <p className="hint">{t('Run coding sessions on another agent that speaks ACP, in chats you are in. The agent decides which actions it asks about, and Tabs stops a session that skips a request in Ask first. Say "use gemini for this" in chat to pick one.')}</p>
      {!st && <Skeleton lines={2} />}
      {agents.map((a, i) => (
        <div key={a.id} className="row gap" data-agent={a.id}>
          <div className="grow">
            <div className="row gap"><strong>{a.name}</strong><span className={`badge ${a.installed ? 'ok' : ''}`.trim()}>{a.installed ? t('Ready to start') : t('Not installed')}</span>{a.unverified && <span className="badge" title={t('Built against a fake agent; never run against the real one')}>{t('Unverified')}</span>}</div>
            <code className="hint">{a.command}</code>
            {a.profile && <p className="hint">{a.profile.note}{a.profile.modes.length > 0 && ` Modes: ${a.profile.modes.join(', ')}.`}{a.signIn && ` Sign-in: ${a.profile.signInMethods?.find((m) => m.id === a.signIn)?.label ?? a.signIn}.`}</p>}
          </div>
          <Switch label={`Use ${a.name}`} checked={a.enabled} onChange={(v) => void save(all().map((x, j) => (j === i ? { ...x, enabled: v } : x)))} />
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(all().filter((_, j) => j !== i))} aria-label={`Remove ${a.name}`}>{t('Remove')}</Button>
        </div>
      ))}
      {st && agents.length === 0 && <p className="hint">{t('No other agent yet. Add one below. Tabs never installs agents; if one is missing, install it yourself.')}</p>}
      {st && agents.some((a) => !a.installed) && <p className="hint">{t('An agent that is not installed is skipped until it is on this Mac\'s PATH. Sign in to an agent with its own login in Terminal.')}</p>}
      {st && (
        <div className="stack gap">
          <div className="row gap">
            <Button size="sm" disabled={busy || browse === 'loading'} loading={browse === 'loading'} onClick={() => (browse ? (setBrowse(null), setChosen(null)) : void openBrowse())}>{browse && browse !== 'loading' ? t('Close browse') : t('Browse agents')}</Button>
          </div>
          {Array.isArray(browse) && (
            <div className="stack gap" data-browse>
              <Field label={t('Browse agents')}>{(id) => <Combobox id={id} label={t('Browse agents')} placeholder={t('Search the ACP Registry')} value={chosen?.id ?? ''} options={browse.map((e) => ({ value: e.id, label: e.name }))} onChange={choose} />}</Field>
              {browseNote && <p className="hint">{browseNote}</p>}
              {browse.length === 0 && <p className="hint">{t('The registry has no agent Tabs can show.')}</p>}
              {chosen && (
                <div className="stack gap" data-registry-entry={chosen.id}>
                  <p className="hint">{t('{v0} · version {version}', { v0: chosen.description || chosen.name, version: chosen.version })}</p>
                  <div className="row gap"><span className={`badge ${chosen.installed ? 'ok' : ''}`.trim()}>{chosen.installed ? t('Installed') : t('Not installed')}</span><span className="hint">{t('Filled in below. Check it, then add it.')}</span></div>
                  {!chosen.installed && (
                    <div className="row gap">
                      <code className="grow">{chosen.install}</code>
                      <Button size="sm" onClick={() => void copy(chosen.install)}>{copied ? t('Copied') : t('Copy')}</Button>
                    </div>
                  )}
                  {!chosen.installed && <p className="hint">{t('Run this in Terminal yourself. Tabs never installs agents.')}</p>}
                </div>
              )}
            </div>
          )}
          <Field label={t('Add an agent')}>{(id) => <Select id={id} label={t('Add an agent')} value={pick} options={options} onChange={setPick} />}</Field>
          {pick === CUSTOM && <Field label={t('Command')}>{(id) => <input id={id} className="input mono" placeholder={t('/path/to/agent --acp')} value={cmd} onChange={(e) => setCmd(e.target.value)} />}</Field>}
          {picked && <p className="hint">{t('Unverified: built against a fake agent, never run against the real one. {note}{v1}', { note: picked.note, v1: picked.modes.length > 0 ? ` Modes: ${picked.modes.join(', ')}.` : '' })}</p>}
          {pick === 'antigravity' && picked?.signInMethods && (
            <>
              <Field label={t('Sign-in method')}>{(id) => <Select id={id} label={t('Sign-in method')} value={signIn} options={picked.signInMethods!.map((m) => ({ value: m.id, label: m.label }))} onChange={setSignIn} />}</Field>
              {method && <p className="hint">{method.hint}</p>}
              {method?.needsProject && <Field label={t('Google Cloud project')}>{(id) => <input id={id} className="input mono" maxLength={63} value={project} onChange={(e) => setProject(e.target.value)} />}</Field>}
              {method?.needsProject && <Field label={t('Google Cloud location')}>{(id) => <input id={id} className="input mono" maxLength={63} placeholder={t('us-central1')} value={location} onChange={(e) => setLocation(e.target.value)} />}</Field>}
            </>
          )}
          {pick === 'pi' && <Field label={t('Launch arguments (optional)')}>{(id) => <input id={id} className="input mono" maxLength={300} placeholder={t('--provider anthropic --model claude-x')} value={launchArgs} onChange={(e) => setLaunchArgs(e.target.value)} />}</Field>}
          <Field label={t('Name (optional)')}>{(id) => <input id={id} className="input" maxLength={60} placeholder={pick === CUSTOM ? t('My agent') : undefined} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <div className="row gap">
            <Button size="sm" variant="primary" disabled={busy || (pick === CUSTOM && !cmd.trim()) || agents.length >= 12} loading={busy} onClick={() => void add()}>{t('Add agent')}</Button>
            <Button size="sm" disabled={busy} onClick={() => void run(() => acpApi.agents(true))}>{t('Check again')}</Button>
          </div>
        </div>
      )}
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}
