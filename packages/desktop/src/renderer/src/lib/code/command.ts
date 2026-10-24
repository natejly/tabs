import { requestPane } from '../bus'

export type CodeAction = { kind: 'pane' }

/** `/code` opens the Coding sessions tab. The agent runs the session. */
export function codeCommand(): CodeAction {
  return { kind: 'pane' }
}

export function runCodeCommand(_args: string, _agentId: string, _notify: (m: string) => void): void {
  requestPane('Coding sessions')
}
