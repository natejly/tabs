import { CODE_CC_MODE_HINTS, CODE_CC_MODE_LABELS, CODE_CC_MODES, CODE_SETTING_SOURCES, type CodeCaps, type CodeCcMode, type CodeCcOptions, type CodeSettingSource } from '@boathouse/protocol'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { errText } from '../api'
import { codeApi } from '../plugins/claude-code/api'
import { Button, Checkbox, Field, Select, type SelectOption } from '../ui'
import { Combobox } from '../ui/index'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'

// No CSS import here (NewTabCoding loads ccstartoptions.css) so the tests can render this file.

/** The start box's Claude Code options as typed: strings and lines until `toCcOptions` reads them. */
export interface CcForm {
  /** 'default' is what Claude Code runs anyway, so it is not sent. */
  mode: CodeCcMode
  thinking: CcThinking
  fallbackModel: string
  agent: string
  outputStyle: string
  /** Checked built-in tools; none checked = every tool. */
  tools: string[]
  /** Extra deny rules, one per line. */
  deny: string
  sysMode: 'append' | 'replace'
  sysText: string
  /** Absolute paths, one per line. */
  addDirs: string
  pluginDirs: string
  /** NAME=value lines. */
  env: string
  mcpConfig: string
  settings: string
  /** None checked = Claude Code's default sources. */
  settingSources: CodeSettingSource[]
  maxTurns: string
  budget: string
  autocompact: '' | 'auto'
  sandbox: boolean
  bare: boolean
  restricted: boolean
  safeMode: boolean
  disableSlashCommands: boolean
  brief: boolean
  promptSuggestions: boolean
  forwardSubagentText: boolean
  debug: boolean
  strictMcp: boolean
  continueLatest: boolean
}
export type CcErrors = Partial<Record<keyof CcForm, string>>
export type CcThinking = '' | 'adaptive' | 'off' | '4096' | '16384' | '32768'
type Toggle = 'sandbox' | 'bare' | 'restricted' | 'safeMode' | 'disableSlashCommands' | 'brief' | 'promptSuggestions' | 'forwardSubagentText' | 'debug' | 'strictMcp' | 'continueLatest'

export const EMPTY_CC: CcForm = {
  mode: 'default', thinking: '', fallbackModel: '', agent: '', outputStyle: '', tools: [], deny: '', sysMode: 'append', sysText: '', addDirs: '', pluginDirs: '', env: '', mcpConfig: '', settings: '',
  settingSources: [], maxTurns: '', budget: '', autocompact: '',
  sandbox: false, bare: false, restricted: false, safeMode: false, disableSlashCommands: false, brief: false, promptSuggestions: false, forwardSubagentText: false, debug: false, strictMcp: false, continueLatest: false,
}

/** Same steps as the session tab's thinking menu (tab/claude.ts THINKING). */
export const CC_THINKING: { value: CcThinking; label: string }[] = [
  { value: '', get label() { return t('Default') } }, { value: 'adaptive', get label() { return t('Adaptive') } }, { value: 'off', get label() { return t('Off') } },
  { value: '4096', get label() { return t('4k tokens') } }, { value: '16384', get label() { return t('16k tokens') } }, { value: '32768', get label() { return t('32k tokens') } },
]
const TOGGLES: { key: Toggle; label: string; note?: string }[] = [
  { key: 'sandbox', get label() { return t('Sandbox') }, note: 'Bash runs isolated' },
  { key: 'bare', get label() { return t('Bare') } },
  { key: 'restricted', get label() { return t('Restricted') } },
  { key: 'safeMode', get label() { return t('Safe mode') } },
  { key: 'disableSlashCommands', get label() { return t('Disable slash commands') } },
  { key: 'brief', get label() { return t('Brief (SendUserMessage)') } },
  { key: 'promptSuggestions', get label() { return t('Prompt suggestions') }, note: 'costs a model call per turn' },
  { key: 'forwardSubagentText', get label() { return t('Subagent text') }, note: 'shown in the transcript' },
  { key: 'debug', get label() { return t('Debug log') } },
  { key: 'strictMcp', get label() { return t('Only listed MCP servers') }, note: 'from the MCP config file' },
  { key: 'continueLatest', get label() { return t('Continue the most recent conversation') }, note: 'runs in the current checkout' },
]
const MODES: SelectOption[] = CODE_CC_MODES.filter((m) => m !== 'acceptEdits').map((m) => ({ value: m, label: CODE_CC_MODE_LABELS[m] }))
const SYS_MODES: SelectOption[] = [{ value: 'append', get label() { return t('Append') } }, { value: 'replace', get label() { return t('Replace') } }]
const AUTOCOMPACT: SelectOption[] = [{ value: '', get label() { return t('Default') } }, { value: 'auto', get label() { return t('Auto') } }]
const SOURCE_LABEL: Record<CodeSettingSource, string> = { user: 'User', project: 'Project', local: 'Local' }

// The server's own limits (claude-code/ccopts.ts), checked here so a mistake shows before the start is sent.
const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/
const ENV_REFUSED = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|SESSION)/
const ENV_RESERVED = /^(BOATHOUSE_|CLAUDE_CONFIG_DIR$|CLAUDE_CODE_DISABLE_BACKGROUND_TASKS$|ANTHROPIC_|PATH$|HOME$|NODE_OPTIONS$|LD_|DYLD_)/
const TOOL = /^[\w-]{1,64}$/
const AGENT = /^[\w.-]{1,64}$/
const STYLE = /^[\w .-]{1,60}$/

/** Non-empty trimmed lines, each once. */
export const ccLines = (s: string): string[] => [...new Set(s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))]
/** POSIX or Windows absolute: the session may run on another computer, and the server checks the path exists there. */
export const isAbsPath = (p: string): boolean => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\')
/** NAME=value lines (a # line is a comment); `bad` holds the lines with no name or no `=`. */
export function parseEnv(s: string): { vars: Record<string, string>; bad: string[] } {
  const vars: Record<string, string> = {}, bad: string[] = []
  for (const line of s.split(/\r?\n/).map((l) => l.trim())) {
    if (!line || line.startsWith('#')) continue
    const i = line.indexOf('=')
    const k = i > 0 ? line.slice(0, i).trim() : ''
    if (!k) { bad.push(line); continue }
    vars[k] = line.slice(i + 1).trim()
  }
  return { vars, bad }
}
const num = (s: string): number | undefined => (s.trim() === '' ? undefined : Number(s.trim()))
const thinkingOf = (t: CcThinking): CodeCcOptions['thinking'] => (t === '' ? undefined : t === 'adaptive' ? { type: 'adaptive' } : t === 'off' ? { type: 'disabled' } : { type: 'enabled', budgetTokens: Number(t) })

/** The form as the start request's `cc`: only what is set, lines parsed and trimmed; undefined when nothing is set. */
export function toCcOptions(f: CcForm): CodeCcOptions | undefined {
  const o: CodeCcOptions = {}
  if (f.mode !== 'default') o.mode = f.mode
  const thinking = thinkingOf(f.thinking)
  if (thinking) o.thinking = thinking
  if (f.fallbackModel.trim()) o.fallbackModel = f.fallbackModel.trim()
  if (f.agent.trim()) o.agent = f.agent.trim()
  if (f.outputStyle.trim()) o.outputStyle = f.outputStyle.trim()
  if (f.tools.length) o.tools = [...new Set(f.tools)]
  const deny = ccLines(f.deny)
  if (deny.length) o.disallowedTools = deny
  if (f.sysText.trim()) o.systemPrompt = { mode: f.sysMode, text: f.sysText.trim() }
  const dirs = ccLines(f.addDirs), plugins = ccLines(f.pluginDirs)
  if (dirs.length) o.addDirs = dirs
  if (plugins.length) o.pluginDirs = plugins
  const env = parseEnv(f.env).vars
  if (Object.keys(env).length) o.env = env
  if (f.mcpConfig.trim()) o.mcpConfig = f.mcpConfig.trim()
  if (f.settings.trim()) o.settings = f.settings.trim()
  if (f.settingSources.length) o.settingSources = CODE_SETTING_SOURCES.filter((s) => f.settingSources.includes(s))
  const turns = num(f.maxTurns), usd = num(f.budget)
  if (turns !== undefined) o.maxTurns = turns
  if (usd !== undefined) o.maxBudgetUsd = usd
  if (f.autocompact === 'auto') o.autocompact = 'auto'
  for (const t of TOGGLES) if (f[t.key]) o[t.key] = true
  return Object.keys(o).length ? o : undefined
}

const pathErr = (p: string): string | undefined =>
  p.length > 1000 ? `Too long: ${p.slice(0, 40)}…` : isAbsPath(p) ? undefined : p.startsWith('~') ? `Write out the full path, not ~: ${p}` : `Not an absolute path: ${p}`
const pathsErr = (s: string): string | undefined => { const l = ccLines(s); return l.length > 10 ? 'At most 10 folders' : l.map(pathErr).find(Boolean) }
function envErr(s: string): string | undefined {
  const { vars, bad } = parseEnv(s)
  if (bad.length) return `Write each line as NAME=value: ${bad[0]}`
  for (const [k, v] of Object.entries(vars)) {
    if (!ENV_NAME.test(k)) return `${k}: names are capital letters, digits and _ (like FOO_BAR)`
    if (ENV_REFUSED.test(k)) return `${k}: put secrets in the vault, not in a session's environment`
    if (ENV_RESERVED.test(k)) return `${k} is set by Tabs`
    if (v.length > 4000 || v.includes('\0')) return `${k}: the value is too long`
  }
  return undefined
}

/** The simple rules the server checks (paths absolute, env names, numbers, sizes), so the owner sees a problem before sending. Keyed by form field; empty = fine. */
export function checkCc(f: CcForm): CcErrors {
  const e: CcErrors = {}
  const put = (k: keyof CcForm, m: string | undefined) => { if (m) e[k] = m }
  const deny = ccLines(f.deny)
  put('deny', deny.length > 50 ? 'At most 50 rules' : deny.find((r) => r.length > 200) ? 'A rule is over 200 characters' : undefined)
  put('sysText', f.sysText.trim().length > 20_000 ? 'At most 20,000 characters' : undefined)
  put('addDirs', pathsErr(f.addDirs))
  put('pluginDirs', pathsErr(f.pluginDirs))
  put('env', envErr(f.env))
  for (const k of ['mcpConfig', 'settings'] as const) if (f[k].trim()) put(k, pathErr(f[k].trim()))
  const turns = num(f.maxTurns), usd = num(f.budget)
  if (turns !== undefined && !(Number.isInteger(turns) && turns >= 1 && turns <= 1000)) put('maxTurns', 'A whole number from 1 to 1000')
  if (usd !== undefined && !(Number.isFinite(usd) && usd > 0 && usd <= 1000)) put('budget', 'More than 0 and at most 1000. Leave it blank for the global setting')
  return e
}

/** The pick lists Claude Code reported for the folder (`caps`); an empty list hides its field. `tools` null: not reported yet (a probe does not list them). */
export function ccPicks(caps: CodeCaps | null | undefined): { models: SelectOption[]; agents: SelectOption[]; styles: SelectOption[]; tools: string[] | null } {
  return {
    models: (caps?.models ?? []).map((m) => ({ value: m.id, label: m.label || m.id })),
    agents: (caps?.agents ?? []).filter((a) => AGENT.test(a.name)).map((a) => ({ value: a.name, label: a.name })),
    styles: (caps?.outputStyles ?? []).filter((s) => STYLE.test(s) && s.toLowerCase() !== 'default').map((s) => ({ value: s, label: s })), // "Default" is the unset choice
    tools: caps?.tools ? caps.tools.filter((t) => TOOL.test(t) && !t.startsWith('mcp__')) : null, // --tools takes built-in tools; MCP tools come with their server
  }
}

/** What Claude Code offers in the folder, read once the options are open (a probe can take seconds). caps: undefined while loading, null when it could not be read. */
export function useCcCaps(repoId: string | undefined, on: boolean): { caps: CodeCaps | null | undefined; err: string | null } {
  const key = repoId ?? ''
  const [got, setGot] = useState<{ key: string; caps: CodeCaps | null; err: string | null } | null>(null)
  useEffect(() => {
    if (!on || (got?.key === key && got.caps)) return
    let dead = false
    setGot(null)
    codeApi.caps(repoId).then((caps) => { if (!dead) setGot({ key, caps, err: null }) }).catch((e) => { if (!dead) setGot({ key, caps: null, err: errText(e) }) })
    return () => { dead = true }
  }, [on, key]) // eslint-disable-line react-hooks/exhaustive-deps -- `got` is the cache this fills; a failed read is tried again on the next open
  return got?.key === key ? { caps: got.caps, err: got.err } : { caps: undefined, err: null }
}

/** A select for a short list, a searchable one past eight (docs/ui/REFERENCE.md). */
function Choice({ label, value, options, onChange, loading, hint }: { label: string; value: string; options: SelectOption[]; onChange(v: string): void; loading?: boolean; hint?: ReactNode }) {
  return (
    <Field label={label}>
      {(id) => (
        <>
          {loading ? <Select id={id} label={label} value="" options={[]} onChange={() => undefined} disabled placeholder={t('Loading…')} />
            : options.length > 8 ? <Combobox id={id} label={label} value={value} options={options} onChange={onChange} />
            : <Select id={id} label={label} value={value} options={options} onChange={onChange} />}
          {hint && <span className="cco-note">{hint}</span>}
        </>
      )}
    </Field>
  )
}

/** Paths, rules or NAME=value lines: monospace, no spellcheck. */
function Lines({ label, value, onChange, error, placeholder }: { label: string; value: string; onChange(v: string): void; error?: string; placeholder: string }) {
  return (
    <Field label={label} error={error}>
      {(id) => <textarea id={id} className="cco-mono" rows={2} value={value} placeholder={placeholder} spellCheck={false} aria-invalid={!!error || undefined} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  )
}

function Text({ label, value, onChange, error, placeholder, type = 'text', min, max, step }: { label: string; value: string; onChange(v: string): void; error?: string; placeholder: string; type?: 'text' | 'number'; min?: number; max?: number; step?: number | 'any' }) {
  return (
    <Field label={label} error={error}>
      {(id) => <input id={id} type={type} className={type === 'text' ? 'cco-mono' : undefined} value={value} placeholder={placeholder} spellCheck={false} min={min} max={max} step={step} aria-invalid={!!error || undefined} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  )
}

/** The quiet line under the start box that opens the options; says how many are set and when one needs fixing. */
export function CcOptionsToggle({ open, onToggle, form, errors, controls }: { open: boolean; onToggle(): void; form: CcForm; errors: CcErrors; controls: string }) {
  const n = Object.keys(toCcOptions(form) ?? {}).length
  const bad = Object.keys(errors).length > 0
  return (
    <Button variant="ghost" size="sm" className={`cco-toggle${bad ? ' bad' : ''}`} aria-expanded={open} aria-controls={open ? controls : undefined} data-testid="cc-options-toggle" onClick={onToggle}>
      <Icon name="chevron" size={11} />{t('Claude Code options')}{n ? ` · ${t('{n} set', { n })}` : ''}{bad ? ` · ${t('needs a fix')}` : ''}
    </Button>
  )
}

/**
 * Claude Code's own per-session options for a start (protocol codeClaude.ts CodeCcOptions), as a compact form. The lists come from what Claude Code reported for the folder;
 * `onChange` takes an updater so quick clicks never drop one another.
 */
export function CcStartOptions({ id, value: f, onChange, caps, capsErr, errors }: { id: string; value: CcForm; onChange(next: (f: CcForm) => CcForm): void; /** undefined while loading, null when unreadable. */ caps: CodeCaps | null | undefined; capsErr?: string | null; errors: CcErrors }) {
  const uid = useId()
  const set = <K extends keyof CcForm>(k: K) => (v: CcForm[K]) => onChange((c) => ({ ...c, [k]: v }))
  const flip = <K extends 'tools' | 'settingSources'>(k: K, item: CcForm[K][number], on: boolean) => onChange((c) => ({ ...c, [k]: on ? [...(c[k] as string[]).filter((x) => x !== item), item] : (c[k] as string[]).filter((x) => x !== item) }))
  const loading = caps === undefined
  const p = ccPicks(caps)
  return (
    <div id={id} className="cco" role="group" aria-label={t('Claude Code options')} data-testid="cc-options">
      <div className="cco-grid">
        {capsErr && <p className="cco-note cco-wide" role="status">{t('Could not read what Claude Code offers here: {capsErr}', { capsErr })}</p>}
        <Choice label={t('Mode')} value={f.mode} options={MODES} onChange={(v) => set('mode')(v as CodeCcMode)} hint={CODE_CC_MODE_HINTS[f.mode]} />
        <Choice label={t('Thinking')} value={f.thinking} options={CC_THINKING} onChange={(v) => set('thinking')(v as CcThinking)} />
        {(loading || p.models.length > 0) && <Choice label={t('Fallback model')} value={f.fallbackModel} options={[{ value: '', label: t('None') }, ...p.models]} onChange={set('fallbackModel')} loading={loading} />}
        {(loading || p.agents.length > 0) && <Choice label={t('Agent')} value={f.agent} options={[{ value: '', label: t('Default') }, ...p.agents]} onChange={set('agent')} loading={loading} />}
        {(loading || p.styles.length > 0) && <Choice label={t('Output style')} value={f.outputStyle} options={[{ value: '', label: t('Default') }, ...p.styles]} onChange={set('outputStyle')} loading={loading} />}
        <Choice label={t('Auto-compact')} value={f.autocompact} options={AUTOCOMPACT} onChange={(v) => set('autocompact')(v as '' | 'auto')} />

        <div className="cco-wide field" role="group" aria-labelledby={`${uid}-tools`}>
          <span className="label" id={`${uid}-tools`}>{t('Tools')}</span>
          {loading ? <span className="cco-note">{t('Loading…')}</span>
            : p.tools?.length
              ? <><div className="cco-checks">{p.tools.map((t) => <Checkbox key={t} checked={f.tools.includes(t)} onChange={(on) => flip('tools', t, on)} label={t} />)}</div><span className="cco-note">{t('None checked: every tool.')}</span></>
              : <span className="cco-note">{t('The list appears once a session has run here. Until then every tool is on.')}</span>}
        </div>

        <div className="cco-wide">
          <Field label={t('System prompt')} error={errors.sysText}>
            {(fid) => (
              <>
                <Select label={t('System prompt: append or replace')} value={f.sysMode} options={SYS_MODES} onChange={(v) => set('sysMode')(v as 'append' | 'replace')} className="inline cco-sysmode" />
                <textarea id={fid} rows={2} value={f.sysText} aria-invalid={!!errors.sysText || undefined} placeholder={f.sysMode === 'replace' ? t('Replaces Claude Code\'s whole system prompt') : t('Added after Claude Code\'s system prompt')} onChange={(e) => set('sysText')(e.target.value)} />
              </>
            )}
          </Field>
        </div>
        <Lines label={t('Extra deny rules')} value={f.deny} onChange={set('deny')} error={errors.deny} placeholder={t('One per line, like Bash(rm -rf *)')} />
        <Lines label={t('Environment')} value={f.env} onChange={set('env')} error={errors.env} placeholder={t('NAME=value, one per line')} />
        <Lines label={t('Extra folders')} value={f.addDirs} onChange={set('addDirs')} error={errors.addDirs} placeholder={t('One absolute path per line')} />
        <Lines label={t('Plugin folders')} value={f.pluginDirs} onChange={set('pluginDirs')} error={errors.pluginDirs} placeholder={t('One absolute path per line')} />
        <Text label={t('MCP config file')} value={f.mcpConfig} onChange={set('mcpConfig')} error={errors.mcpConfig} placeholder={t('/absolute/path/mcp.json')} />
        <Text label={t('Settings file')} value={f.settings} onChange={set('settings')} error={errors.settings} placeholder={t('/absolute/path/settings.json')} />

        <div className="cco-wide field" role="group" aria-labelledby={`${uid}-src`}>
          <span className="label" id={`${uid}-src`}>{t('Setting sources')}</span>
          <div className="cco-row">{CODE_SETTING_SOURCES.map((s) => <Checkbox key={s} checked={f.settingSources.includes(s)} onChange={(on) => flip('settingSources', s, on)} label={SOURCE_LABEL[s]} />)}</div>
          <span className="cco-note">{t('None checked: Claude Code\'s default.')}</span>
        </div>
        <Text label={t('Max turns')} type="number" min={1} max={1000} step={1} value={f.maxTurns} onChange={set('maxTurns')} error={errors.maxTurns} placeholder={t('No limit')} />
        <Text label={t('Budget (USD)')} type="number" min={0} max={1000} step="any" value={f.budget} onChange={set('budget')} error={errors.budget} placeholder={t('Global setting')} />

        <div className="cco-wide cco-checks">
          {TOGGLES.map((t) => <Checkbox key={t.key} checked={f[t.key]} onChange={(on) => set(t.key)(on)} label={t.note ? <>{t.label} <span className="cco-note">· {t.note}</span></> : t.label} />)}
        </div>
      </div>
    </div>
  )
}
