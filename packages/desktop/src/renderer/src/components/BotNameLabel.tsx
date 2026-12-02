import type { Agent } from '@boathouse/protocol'
import { botStyleOf } from '../lib/botColor'

/** The Bot's name above the first message of a run. Crew chats colour it per Bot (it tells speakers apart); a one-Bot chat (`solo`) keeps it quiet, in secondary text. */
export function BotNameLabel({ agent, solo }: { agent?: Agent; solo?: boolean }) {
  const name = agent?.name ?? 'A Bot'
  return <div className={`sender-name bot-scope${solo ? ' solo' : ''}`} style={botStyleOf(agent)} title={name} data-bot-name={name}>{name}</div>
}
