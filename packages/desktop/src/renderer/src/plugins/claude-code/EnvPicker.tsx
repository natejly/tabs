import type { CodeMachine } from '@tabs/protocol'
import { AUTO_MACHINE, chooseMachine, envOptions, machineName, platformLabel } from '../../lib/codeMachines'
import { Select } from '../../ui'
import { Icon } from '../../components/icons'
import { t } from '../../../../shared/i18n'

/**
 * Where a coding session runs, top right of the coding view. Editable on the New tab (offline computers are disabled, with the reason in the row);
 * read-only on a started session (`value` is its computer, `label` its name from the server).
 */
export function EnvPicker({ machines, value, onChange, readOnly, label, auto }: { machines: CodeMachine[]; value: string | undefined; onChange?(id: string): void; readOnly?: boolean; label?: string; /** Offer Auto: the server picks from the owner's ranked list. */ auto?: boolean }) {
  const cur = machines.find((m) => m.id === value)
  if (readOnly) {
    const name = machineName(machines, value, label)
    if (!name) return null
    return <span className="env-picker env-ro" data-testid="env-picker" title={name} aria-label={`Runs on ${name}`}><Icon name="laptop" size={14} /><span className="env-name">{name.replace(/\.local$/, '')}</span>{cur && <span className="hint">{platformLabel(cur.platform)}</span>}</span>
  }
  if (!machines.length) return null
  return (
    <span className="env-picker" data-testid="env-picker">
      <Select label={t('Run on')} value={value ?? ''} options={[...(auto ? [{ value: AUTO_MACHINE, label: t('Auto') }] : []), ...envOptions(machines)]} onChange={(v) => onChange?.(v)} />
    </span>
  )
}
export { chooseMachine }
