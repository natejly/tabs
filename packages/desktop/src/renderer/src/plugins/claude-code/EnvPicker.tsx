import type { CodeMachine } from '@boathouse/protocol'
import { chooseMachine, envOptions, machineName, platformLabel } from '../../lib/codeMachines'
import { Select } from '../../ui'
import { Icon } from '../../components/icons'

/**
 * Where a coding session runs, top right of the coding view. Editable on the New tab (offline computers are disabled, with the reason in the row);
 * read-only on a started session (`value` is its computer, `label` its name from the server).
 */
export function EnvPicker({ machines, value, onChange, readOnly, label, hereName }: { machines: CodeMachine[]; /** The computer this app's server runs on: a session run by its daemon (no server of its own) stops being driven when it closes. */ hereName?: string; value: string | undefined; onChange?(id: string): void; readOnly?: boolean; label?: string }) {
  const cur = machines.find((m) => m.id === value)
  if (readOnly) {
    const name = machineName(machines, value, label)
    if (!name) return null
    return <span className="env-picker env-ro" data-testid="env-picker" title={name} aria-label={`Runs on ${name}`}><Icon name="laptop" size={14} /><span className="env-name">{name.replace(/\.local$/, '')}</span>{cur && <span className="hint">{platformLabel(cur.platform)}</span>}</span>
  }
  if (!machines.length) return null
  return (
    <span className="env-picker" data-testid="env-picker">
      <Select label="Run on" value={value ?? ''} options={envOptions(machines)} onChange={(v) => onChange?.(v)} />
      {cur && cur.canRun && <span className="hint" role="status" data-testid="env-owner">{cur.peerId ? `Runs under ${cur.label}'s own Tabs server: it keeps going when this computer is closed.` : !cur.server && hereName ? `This session pauses while ${hereName} is closed.` : ''}</span>}
      {cur && !cur.canRun && <span className="hint error-text" role="status" data-testid="env-reason">{cur.reason ?? 'Not available'}</span>}
    </span>
  )
}
export { chooseMachine }
