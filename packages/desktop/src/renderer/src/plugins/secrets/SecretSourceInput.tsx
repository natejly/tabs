import { OP_REF, parseSecretRef, secretRefText, type SecretProviderView } from '@boathouse/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../../api'
import { askConfirm, Button, Select } from '../../ui'
import { looksPastedKey } from '../../lib/secretPaste'
import { t } from '../../../../shared/i18n'

/** Providers, read once and shared by every picker on the page. Kept until `reloadProviders` (the Secrets section calls it after a change). */
let cache: Promise<SecretProviderView[]> | undefined
const listeners = new Set<() => void>()
export const reloadProviders = (): void => { cache = undefined; listeners.forEach((f) => f()) }
const load = (): Promise<SecretProviderView[]> => (cache ??= api.secretProviders().then((r) => r.providers, () => []))
export function useSecretProviders(): SecretProviderView[] {
  const [list, setList] = useState<SecretProviderView[]>([])
  useEffect(() => {
    let live = true
    const run = () => { void load().then((l) => live && setList(l)) }
    run(); listeners.add(run)
    return () => { live = false; listeners.delete(run) }
  }, [])
  return list
}

const LITERAL = ''
/**
 * A credential field with a source picker: the value itself, or a secret provider (1Password) plus a reference such as `op://vault/item/field`.
 * `value` and `onChange` carry the field's text as stored: a literal, or `{{secret:<provider>:op://...}}`. With no provider added it is the plain input it replaces.
 * Check reads the reference once and says whether it worked; the value is never shown or kept.
 */
export function SecretSourceInput({ id, label, value, onChange, input, placeholder, disabled }: {
  id?: string; label: string; value: string; onChange(v: string): void
  /** Draws the literal input (so each caller keeps its own type, class and placeholder). */
  input: (p: { value: string; onChange(v: string): void }) => ReactNode
  placeholder?: string; disabled?: boolean
}) {
  const providers = useSecretProviders()
  const parsed = parseSecretRef(value)
  const [src, setSrc] = useState(parsed?.provider ?? LITERAL)
  const [ref, setRef] = useState(parsed?.ref ?? '')
  const [msg, setMsg] = useState('')
  useEffect(() => { const p = parseSecretRef(value); if (p) { setSrc(p.provider); setRef(p.ref) } }, [value])
  if (!providers.length && !parsed) return <>{input({ value, onChange })}</>
  // A pasted value shaped like a key is confirmed first; the owner can store it as a reference instead (the reference is read when used, the key never lands here).
  const typed = (v: string) => {
    if (!looksPastedKey(value, v)) return onChange(v)
    void askConfirm({ title: t('That looks like an API key'), body: t('Store it as a reference in {p} instead? The key then stays in your password manager and is read only when used.', { p: providers[0]!.name }), confirmLabel: t('Use a reference') }).then((ref) => { if (ref) pick(providers[0]!.name); else onChange(v) })
  }
  const pick = (v: string) => { setSrc(v); setMsg(''); onChange(v === LITERAL ? '' : OP_REF.test(ref) ? secretRefText(v, ref) : '') }
  const edit = (r: string) => { setRef(r); setMsg(''); onChange(OP_REF.test(r) ? secretRefText(src, r) : '') }
  const check = async () => { setMsg('Checking…'); try { const r = await api.secretCheck({ provider: src, ref }); setMsg(r.ok ? `Resolves (${r.length} character${r.length === 1 ? '' : 's'}). Not stored.` : r.error ?? 'Could not read it.') } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not check') } }
  const names = providers.map((p) => p.name)
  const options = [{ value: LITERAL, label: t('Value') }, ...(src && !names.includes(src) ? [{ value: src, label: `${src} (removed)` }] : []), ...names.map((n) => ({ value: n, label: `1Password: ${n}` }))]
  return (
    <div className="stack gap-1 grow">
      <div className="row gap">
        <Select label={`Source of ${label}`} value={src} options={options} disabled={disabled} onChange={pick} />
        {src === LITERAL
          ? input({ value, onChange: typed })
          : <input id={id} className="mono grow" type="text" autoComplete="off" spellCheck={false} aria-label={`Reference for ${label}`} placeholder={placeholder ?? 'op://vault/item/field'} disabled={disabled} value={ref} onChange={(e) => edit(e.target.value)} />}
        {src !== LITERAL && <Button type="button" size="sm" disabled={disabled || !OP_REF.test(ref)} onClick={() => void check()}>{t('Check')}</Button>}
      </div>
      {msg && <p className="hint" role="status">{msg}</p>}
    </div>
  )
}
