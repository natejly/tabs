import { SecretSourceInput } from '../secrets/SecretSourceInput'
import { rich } from '../../lib/i18nRich'
import { CODE_ENGINE_LABELS, LAUNCH_ARGS_MAX, LAUNCH_ENV_MAX, type EngineLaunch, type LaunchEngine, type LaunchEnvVar } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { Button, Checkbox, Select, Skeleton } from '../../ui'
import { profilesApi } from './api'
import { t } from '../../../../shared/i18n'

/** Known variables per engine: the API-key and endpoint instances of T3 ("a second Claude on a proxy, a Codex on an API key"). */
const PRESETS: Record<LaunchEngine, { label: string; key: string; sensitive: boolean }[]> = {
  'claude-code': [{ get label() { return t('Anthropic API key') }, key: 'ANTHROPIC_API_KEY', sensitive: true }, { get label() { return t('Anthropic endpoint') }, key: 'ANTHROPIC_BASE_URL', sensitive: false }, { get label() { return t('Auth token') }, key: 'ANTHROPIC_AUTH_TOKEN', sensitive: true }],
  codex: [{ get label() { return t('OpenAI API key') }, key: 'OPENAI_API_KEY', sensitive: true }, { get label() { return t('OpenAI endpoint') }, key: 'OPENAI_BASE_URL', sensitive: false }],
  'cursor-cli': [{ get label() { return t('Cursor API key') }, key: 'CURSOR_API_KEY', sensitive: true }],
  grok: [{ get label() { return t('xAI API key') }, key: 'XAI_API_KEY', sensitive: true }],
}

/** Environment variables, launch arguments and CLI path for an engine (`profile` = `default`) or one account. A saved sensitive value is never shown again: leave it blank to keep it. */
export function LaunchEditor({ engine, profile }: { engine: LaunchEngine; profile: string }) {
  const [cur, setCur] = useState<EngineLaunch | null>(null)
  const [env, setEnv] = useState<LaunchEnvVar[]>([])
  const [args, setArgs] = useState('')
  const [binary, setBinary] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const apply = (l: EngineLaunch) => { setCur(l); setEnv(l.env); setArgs(l.args.join('\n')); setBinary(l.binary) }
  useEffect(() => { void profilesApi.launch(engine, profile).then(apply).catch((e) => setErr(errText(e))) }, [engine, profile])
  if (!cur) return err ? <p className="error-text" role="alert">{err}</p> : <Skeleton lines={2} />
  const set = (i: number, patch: Partial<LaunchEnvVar>) => { setSaved(false); setEnv(env.map((v, j) => (j === i ? { ...v, ...patch } : v))) }
  const save = async () => {
    setErr(null)
    try {
      apply(await profilesApi.saveLaunch({ engine, profile, env: env.map(({ set: _s, ...v }) => v), args: args.split('\n').map((a) => a.trim()).filter(Boolean), binary: binary.trim() }))
      setSaved(true)
    } catch (e) { setErr(errText(e)) }
  }
  const label = profile === 'default' ? `${CODE_ENGINE_LABELS[engine]}` : 'this account'
  return (
    <div className="stack gap-2" role="group" aria-label={`Environment and launch for ${label}`} data-setting={`models.launch.${engine}.${profile}`}>
      <p className="hint">{profile === 'default' ? t('Every {engine} session gets these variables.', { engine: CODE_ENGINE_LABELS[engine] }) : t("Added on top of the engine's own variables, and its arguments replace the engine's.")} {rich('A value can be <m>{{vault:name}}</m> to read a Vault secret, or read from a 1Password account added under Safety. Sensitive values are stored sealed and never shown again.', { m: (c) => <span className="mono">{c}</span> })}</p>
      {env.map((v, i) => (
        <div className="row gap" key={i}>
          <input type="text" className="mono" aria-label={t('Variable name')} placeholder={t('NAME')} maxLength={64} value={v.key} onChange={(e) => set(i, { key: e.target.value })} />
          <SecretSourceInput label={`Value of ${v.key || 'variable'}`} value={v.value ?? ''} onChange={(t) => set(i, { value: t })} input={(p) => <input type={v.sensitive ? 'password' : 'text'} autoComplete="off" className="grow" aria-label={`Value of ${v.key || 'variable'}`} placeholder={v.sensitive && v.set ? t('Saved. Leave blank to keep') : t('Value')} value={p.value} onChange={(e) => p.onChange(e.target.value)} />} />
          <Checkbox checked={!!v.sensitive} onChange={(on) => set(i, { sensitive: on })} label={t('Sensitive')} />
          <Button size="sm" onClick={() => { setSaved(false); setEnv(env.filter((_, j) => j !== i)) }}>{t('Remove')}</Button>
        </div>
      ))}
      <div className="row gap">
        <Button size="sm" disabled={env.length >= LAUNCH_ENV_MAX} onClick={() => { setSaved(false); setEnv([...env, { key: '', value: '' }]) }}>{t('Add variable')}</Button>
        <Select label={t('Add a known variable')} value="" options={[{ value: '', label: t('Add a known variable…') }, ...PRESETS[engine].map((p) => ({ value: p.key, label: p.label }))]} onChange={(k) => { const p = PRESETS[engine].find((x) => x.key === k); if (p && !env.some((v) => v.key === p.key)) { setSaved(false); setEnv([...env, { key: p.key, value: '', sensitive: p.sensitive }]) } }} />
      </div>
      <label className="stack gap-1"><span>{t('Launch arguments, one per line (up to {LAUNCH_ARGS_MAX})', { LAUNCH_ARGS_MAX })}</span><textarea rows={3} className="mono" aria-label={t('Launch arguments')} value={args} onChange={(e) => { setSaved(false); setArgs(e.target.value) }} /></label>
      <label className="stack gap-1"><span>{t('CLI path (empty uses the usual one)')}</span><input type="text" className="mono" aria-label={t('CLI path')} placeholder={t('/absolute/path/to/cli')} value={binary} onChange={(e) => { setSaved(false); setBinary(e.target.value) }} /></label>
      <div className="row gap"><Button size="sm" variant="primary" onClick={() => void save()}>{t('Save')}</Button>{saved && <span className="hint" role="status">{t('Saved. Applies to the next session.')}</span>}</div>
      {err && <p className="error-text" role="alert">{err}</p>}
    </div>
  )
}
