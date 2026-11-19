import { codeBotsOf, type CodeSession } from '@boathouse/protocol'
import type { Agent } from '@boathouse/protocol'
import { Button, Combobox, Select } from '../../../ui'

/** Who shares the session: the owner is always in; the header lists the Bots that take part, each removable, and a select hands it to another (owner actions, no card). */
export function Participants({ s, agents, busy, onAdd, onRemove }: { s: Pick<CodeSession, 'agentId' | 'bots'>; agents: Agent[]; busy: boolean; onAdd(botId: string): void; onRemove(botId: string): void }) {
  const ids = codeBotsOf(s)
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? 'A Bot'
  const options = agents.filter((a) => !ids.includes(a.id)).map((a) => ({ value: a.id, label: a.name }))
  return (
    <span className="ct-shared" data-testid="ct-shared" title="You and these Bots can all message this session at any time">
      <span className="truncate">{ids.length ? `Shared with ${ids.map(name).join(', ')}` : 'Only you'}</span>
      {ids.map((id) => <Button key={id} size="sm" variant="ghost" disabled={busy} aria-label={`Remove ${name(id)}`} title={`Remove ${name(id)} from this session`} onClick={() => onRemove(id)}>Remove {name(id)}</Button>)}
      {options.length >= 9 ? <Combobox label="Hand to a Bot" value="" options={options.map((o) => o.label)} onChange={(n) => { const o = options.find((x) => x.label === n); if (o) onAdd(o.value) }} />
        : options.length > 0 && <Select label="Hand to a Bot" placeholder="Hand to…" value="" options={options} disabled={busy} onChange={onAdd} />}
    </span>
  )
}
